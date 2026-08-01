/** biome-ignore-all lint/suspicious/noExplicitAny: <due to funky inference with the heavily generic builder, `any` is required to quench It> */
import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { SerialColumn } from "@/column/serial";
import type { ColumnLike } from "@/column/shared/keypath";
import {
	type ColumnBuilder,
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
} from "./../column/base";
import { createInvalidSchemaError } from "../shared/error";
import {
	type AnyIdxBuilderResult,
	IDX_BUILDER_INITIALIZERS,
	type IdxBuilder,
	type IdxBuilderCallback,
	IdxBuilderTypeEnum,
	type IdxName,
	type PrimaryKeyBuilderResult,
	type SecondaryKeyBuilderResult,
} from "./index-builder";
import { type Migration, MigrationBuilder } from "./migration/builder";
import type { executeMigrations } from "./migration/executor";
import { ensureIndexesAndConstraintsExist } from "./shared";
import type {
	InferTableColumnRecordType,
	MapColumnBuilderToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/types/column";

export const MIN_TABLE_VERSION = 1;

interface TableOptions {
	/** If `true`, hashes for migrations are enabled and verified before application.
	 *
	 * NOTE: When toggling from:
	 * - `true` / `false` to `false`, the hashes are cleared and no verification occurs (so more efficient if you're really sure not to accidentally mess up old migrations!)
	 * - `false` to `true`, your migrations are implicitly trusted to be correct, and are used as the baseline to regenerate all the hashes. This will likely be more intensive since it has to generate them all again
	 * - `true` to `true`, old migrations will be always verified, and if new ones are added, those are hashed and combined too
	 *
	 * NOTE: Due to conservative limitations, functions are the hardest to determine stable hashes for, so multiple semantically-different functions may still generate the same hash.
	 *
	 * NOTE: Hash verification covers structural / schema-shape changes (type, nullability,
	 * presence of keys) and operation additions / removals / reorderings. It does NOT detect
	 * changes to callback function bodies (transforms, backfiller logic, computations, codecs,
	 * validators, defaults), since functions are intentionally hashed by arity only.
	 *
	 * @default true
	 */
	readonly verifyMigrations: boolean;
}

const DEFAULT_TABLE_OPTIONS = {
	verifyMigrations: true,
} as const satisfies TableOptions;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)

/** Stores the static schema for a table; the columns, indexes and migrations that add or drop either */
export class Table<
	const TName extends string = string,
	const TColumnBuilders extends TableColumnBuilderRecord = any,
	const TColumns extends TableColumnRecord = any,
> {
	declare $inferInsert: InferTableColumnRecordType<this["columns"], "insert">;

	declare $inferSelect: InferTableColumnRecordType<this["columns"], "select">;

	declare $inferUpdate: InferTableColumnRecordType<this["columns"], "update">;

	#columnRecord: TableColumnRecord;
	/** Keyed by the column name */
	#columnToKeys: ReadonlyMap<string, ReadonlyArray<AnyIdxBuilderResult>>;
	#initPromise?: Promise<this>;
	#isInitialized = false;
	#secondaryKeyMap: ReadonlyMap<IdxName, SecondaryKeyBuilderResult>;
	#name: TName;
	readonly #options: TableOptions;
	#pendingMigrations: Migration[] = [];
	#primaryKey: PrimaryKeyBuilderResult;
	/** Updated after migrations are ran */
	#version = MIN_TABLE_VERSION;

	constructor(
		name: TName,
		columnBuilders: TableColumnBuilderRecord,
		idxCb?: IdxBuilderCallback,
		options: TableOptions = DEFAULT_TABLE_OPTIONS,
	) {
		this.#name = name;
		this.#options = options;

		const cols = this.#processColumnBuilders(columnBuilders);

		this.#columnRecord = cols;

		const idxBuilders = idxCb?.(cols, IDX_BUILDER_INITIALIZERS) ?? [];

		const { sks, pk } = this.#processIndexesAndConstraints(idxBuilders);

		this.#secondaryKeyMap = sks;
		this.#primaryKey = pk;

		this.#columnToKeys = this.#getColumnToKeysMapping(pk, ...sks.values());
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations
	 *
	 * Alias of `columns`
	 */
	get c(): this["columns"] {
		return this.#getColumns();
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations */
	get columns(): TColumns {
		return this.#getColumns();
	}

	get name(): TName {
		return this.#name;
	}

	/** Readonly accessor for the table's primary key */
	get pk(): Readonly<PrimaryKeyBuilderResult> {
		return this.#primaryKey;
	}

	/** Readonly accessor for the table's secondary-key map. */
	get skMap(): ReadonlyMap<IdxName, Readonly<SecondaryKeyBuilderResult>> {
		return this.#secondaryKeyMap;
	}

	get version(): number {
		return this.#version;
	}

	/**
	 *
	 * @param columnThing Either a column, column + key path, or the column name
	 * @returns A readonly array containing all the indexes that said column is a part of
	 */
	keysFor(
		columnThing: ColumnLike | string,
	): ReadonlyArray<AnyIdxBuilderResult> {
		// We normalize to a name over an id, since within a table, a column's name SHOULD be unique
		const columnName =
			typeof columnThing === "string"
				? columnThing
				: getColumnFromColumnLike(columnThing).name;

		return this.#columnToKeys.get(columnName) ?? [];
	}

	/** Chainable migrations.
	 *
	 * You can add, drop, or create columns / indexes with the provided migration builder from the callback. Within a single migration, operations are carried out in the same order you created them.
	 *
	 * Adding or removing primary key constraints is not allowed since it requires a full table rebuild (which is out-of-scope for this method), and will throw runtime errors. Use `.recreate()` for such
	 *
	 * NOTE: Previously created migrations should not be changed! The engine uses the order of migration creation alongisde internal versioning metadata to determine what migrations to run, so changing previous migrations may cause unintended consequences and errors. Just chain a new migration on top of the previous ones instead.
	 */
	migrate<const TMigratedColumns extends TableColumnRecord>(
		migrator: (
			migrator: MigrationBuilder<TColumns>,
		) => MigrationBuilder<TMigratedColumns>,
	): Table<TName, TColumnBuilders, TMigratedColumns> {
		const pkColumnNames = new Set<string>();

		for (const columnLike of this.#primaryKey.columnLikes) {
			pkColumnNames.add(getColumnFromColumnLike(columnLike).name);
		}

		const migration = migrator(new MigrationBuilder(this.#name, pkColumnNames));

		this.#pendingMigrations.push(migration["~build"]());

		return this as never;
	}

	/**
	 * Recreates the entire table from scratch. This is useful for when you want to make breaking changes to the table schema, such as changing primary key constraints, that are not supported by the `.migrate()` method, while additionally allowing you to map the data from the old schema to the new one within the callback. Note that this will be significantly more expensive than using `migrate`, especially with large tables, so it should only be used when necessary.
	 */
	recreate() {
		// TODO
	}

	async #ensureTableSchemaExists(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		if (await adapter.schema.hasTable({ name: this.name, trx })) return;

		const [firstColumnLike, ...otherColumnLikes] = this.#primaryKey.columnLikes;

		const isCompositePk = !!otherColumnLikes.length;

		const shouldAutoIncrementPk =
			!isCompositePk &&
			getColumnFromColumnLike(firstColumnLike) instanceof SerialColumn;

		await adapter.schema.createTable({
			name: this.name,
			options: {
				autoIncrement: shouldAutoIncrementPk,
				pathData: [
					getFullKeyPathFromColumnLike(firstColumnLike),
					...otherColumnLikes.map(getFullKeyPathFromColumnLike),
				],
			},
			trx,
		});
	}

	#getColumns(): TColumns;
	#getColumns() {
		return this.#columnRecord;
	}

	#getColumnToKeysMapping(
		...idxs: ReadonlyArray<AnyIdxBuilderResult>
	): ReadonlyMap<string, ReadonlyArray<AnyIdxBuilderResult>> {
		const mapping = new Map<string, ReadonlyArray<AnyIdxBuilderResult>>();

		for (const idx of idxs) {
			for (const columnLike of idx.columnLikes) {
				const columnName = getColumnFromColumnLike(columnLike).name;

				mapping.set(columnName, (mapping.get(columnName) ?? []).concat(idx));
			}
		}

		return mapping;
	}

	#processColumnBuilders(
		builders: TableColumnBuilderRecord,
	): TableColumnRecord {
		const builtColumns: TableColumnRecord = {};

		let foundSerialPkColumn: SerialColumn | undefined;

		for (const key in builders) {
			// biome-ignore lint/style/noNonNullAssertion: <Bounded iteration so cannot be undefined>
			const builtColumn = builders[key]!["~build"](this.name, key);

			if (builtColumn instanceof SerialColumn) {
				if (foundSerialPkColumn)
					throw createInvalidSchemaError(
						`Cannot have more than one serial column since it serves as a primary key. Already have '${foundSerialPkColumn.name}'. Got '${builtColumn.name}'`,
					);

				foundSerialPkColumn = builtColumn;
			}

			builtColumns[key] = builtColumn;
		}

		return builtColumns;
	}

	#processIndexesAndConstraints(idxs: ReadonlyArray<IdxBuilder>): {
		sks: Map<IdxName, SecondaryKeyBuilderResult>;
		pk: PrimaryKeyBuilderResult;
	} {
		let existingPkConstraint: PrimaryKeyBuilderResult | undefined;

		const secondaryKeys = new Map<IdxName, SecondaryKeyBuilderResult>();

		for (const idx of idxs) {
			const builtIdxData = idx["~build"]();

			if (builtIdxData.type === IdxBuilderTypeEnum.PK) {
				if (existingPkConstraint)
					throw createInvalidSchemaError(
						`Cannot have more than one primary key. Already have '${existingPkConstraint.columnLikes.join(", ")}'. Got '${builtIdxData.columnLikes.join(", ")}'`,
					);

				existingPkConstraint = { ...builtIdxData, type: IdxBuilderTypeEnum.PK };
			} else {
				if (
					builtIdxData.columnLikes.some(
						(columnLike, _, arr) =>
							getColumnFromColumnLike(columnLike) instanceof SerialColumn &&
							arr.length > 1,
					)
				)
					throw createInvalidSchemaError(
						"Serial columns are not allowed in composite schemas",
					);

				secondaryKeys.set(builtIdxData.name, builtIdxData);
			}
		}

		if (!existingPkConstraint)
			throw createInvalidSchemaError(
				"A primary key was no supplied but is required",
			);

		return { pk: existingPkConstraint, sks: secondaryKeys };
	}

	/** Lazy intialization of a table to storage via the adapter.
	 *
	 * Uses the column builders and other provided data to intialize the table, if not present.
	 *
	 * NOTE: For consistency, this must be called only during database upgrades (to abide to indexedDB semantics), and no unrelated awaits should be called
	 *
	 * @throws if the adapter fails to initialize the table in storage, or the table underneath doesn't match the expected schema.
	 * @returns the same table instance
	 */
	async "~init"(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor?: typeof executeMigrations,
	): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#initPromise) return this.#initPromise;

		this.#initPromise = new Promise<this>((res, rej) =>
			(async () => {
				try {
					await this.#ensureTableSchemaExists(adapter, trx);

					await ensureIndexesAndConstraintsExist({
						adapter,
						secondaryKeys: this.#secondaryKeyMap.values(),
						table: this.#name,
						trx,
					});

					// If migrations exist, this will be defined
					if (migrationExecutor) {
						const {
							columns: migratedColumnRecord,
							secondaryKeyMap: migratedSecondaryKeyMap,
							version: updatedVersion,
						} = await migrationExecutor({
							adapter,
							migrations: this.#pendingMigrations,
							primaryKey: this.#primaryKey,
							secondaryKeyMap: this.#secondaryKeyMap,
							table: this,
							trx,
							verifyHash: this.#options.verifyMigrations,
						});

						// Update the table's columns, secondary keys, and version. The key map is rebuilt so `keysFor` reflects post-migration reality.
						this.#columnRecord = migratedColumnRecord;
						this.#secondaryKeyMap = migratedSecondaryKeyMap;
						this.#columnToKeys = this.#getColumnToKeysMapping(
							this.#primaryKey,
							...migratedSecondaryKeyMap.values(),
						);
						this.#version = updatedVersion;

						// After a successful migration, no need for keeping the migration details
						this.#pendingMigrations = [];
					}

					this.#isInitialized = true;

					res(this);
				} catch (e) {
					rej(e);
				}
			})(),
		);

		return this.#initPromise;
	}

	/** @internal */
	get "~pendingMigrations"(): ReadonlyArray<Migration> {
		return this.#pendingMigrations;
	}
}

/**
 *
 * @param name The name of the table
 * @param columnBuilders A record of column builder classes
 * @param idxCb A callback that returns an array of all the indexes to create. For your sake, keep this as a simple, deterministic, pure function
 * @param options Extra table options
 * @returns The built and type-safe table instance
 */
export function createTable<
	const TName extends string,
	const TColumnBuilders extends Record<string, ColumnBuilder>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	idxCb: IdxBuilderCallback<MapColumnBuilderToColumns<TColumnBuilders>>,
	options: Partial<TableOptions> = {},
): Table<TName, TColumnBuilders, MapColumnBuilderToColumns<TColumnBuilders>> {
	return new Table(name, columnBuilders, idxCb as never, {
		...DEFAULT_TABLE_OPTIONS,
		...options,
	});
}
