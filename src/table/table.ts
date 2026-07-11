/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
// biome-ignore-all lint/suspicious/noExplicitAny: <Something about invarinace with the `.migrate()` method>

import type {
	StorageAdapter,
	StorageTable,
	StorageTransaction,
} from "@/adapter/base";
import { SerialColumn } from "@/column/serial";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import {
	type ColumnBuilder,
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
} from "./../column/base";
import {
	type MigrationAnyColumnOperations,
	MigrationBuilder,
} from "./../migration/builder";
import type { executeMigrations } from "./../migration/executor";
import { createInvalidSchemaError } from "../shared/error";
import type {
	InferTableColumnRecordType,
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./../table/shared/column";
import {
	IDX_BUILDER_INITIALIZERS,
	type IdxBuilder,
	IdxBuilderTypeEnum,
	type IdxName,
	type PrimaryKeyBuilderResult,
	type SecondaryKeyBuilderResult,
} from "./index-builder";

type IdxBuilders = readonly [IdxBuilder, ...IdxBuilder[]];

// todo, find a way to make autoIncrement number builders optional in inserts tldr. make a `serial()` column type
type IdxBuilderCb<TColumns extends TableColumnRecord = TableColumnRecord> = (
	columns: TColumns,
	builders: typeof IDX_BUILDER_INITIALIZERS,
) => IdxBuilders;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)

/** Stores the static schema for a table; the columns, indexes and migrations that add or drop either */
export class Table<
	const TName extends string = string,
	const TColumnBuilders extends
		TableColumnBuilderRecord = TableColumnBuilderRecord,
> {
	declare $inferInsert: InferTableColumnRecordType<this["columns"], "insert">;

	declare $inferSelect: InferTableColumnRecordType<this["columns"], "select">;

	declare $inferUpdate: InferTableColumnRecordType<this["columns"], "update">;

	#columnRecord: TableColumnRecord;
	#initPromise?: Promise<this>;
	#isInitialized = false;
	#secondaryKeys: Map<IdxName, SecondaryKeyBuilderResult>;
	#name: TName;
	#pendingMigrations: MigrationAnyColumnOperations[] = [];
	#primaryKey: PrimaryKeyBuilderResult;
	#version = 1;

	constructor(
		name: TName,
		columnBuilders: TableColumnBuilderRecord,
		idxCb?: IdxBuilderCb,
	) {
		this.#name = name;

		const cols = this.#processColumnBuilders(columnBuilders);

		this.#columnRecord = cols;

		const idxBuilders = idxCb?.(cols, IDX_BUILDER_INITIALIZERS) ?? [];

		const { sks, pk } = this.#processIndexesAndConstraints(idxBuilders);

		this.#secondaryKeys = sks;
		this.#primaryKey = pk;
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations
	 *
	 * Alias of `columns`
	 */
	get c(): this["columns"] {
		return this.#getColumns();
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations */
	get columns(): MapBuilderRecordToColumns<TColumnBuilders> {
		return this.#getColumns();
	}

	get name(): TName {
		return this.#name;
	}

	get version(): number {
		return this.#version;
	}

	/** Chainable migrations.
	 *
	 * You can add, drop, or create composite indexes with the provided migration builder from the callback. Within a single migration, operations are carried out in the same order you created them.
	 *
	 * Adding or removing primary key constraints (single or composite) is not allowed since it requires a full table rebuild (which is out-of-scope for this method), and will throw runtime errors. Use `.recreate()` for such
	 *
	 * NOTE: Previously created migrations should not be changed! The engine uses the order of migration creation alongisde internal versioning metadata to determine what migrations to run, so changing previous migrations may cause unintended consequences and errors. Just chain a new migration on top of the previous ones instead.
	 */
	migrate<const TMigratedBuilders extends TableColumnBuilderRecord>(
		migrator: (
			/** Chained builder for ergonomically adding or dropping columns. */
			migrator: MigrationBuilder<TColumnBuilders>,
		) => MigrationBuilder<TMigratedBuilders>,
	): Table<TName, TMigratedBuilders>;
	migrate(migrator: (migrator: MigrationBuilder) => MigrationBuilder) {
		const migration = migrator(new MigrationBuilder());

		this.#pendingMigrations.push(migration["~build"]());

		this.#version++;

		return this;
	}

	/**
	 * Recreates the entire table from scratch. This is useful for when you want to make breaking changes to the table schema, such as changing primary key constraints, that are not supported by the `.migrate()` method, while additionally allowing you to map the data from the old schema to the new one within the callback. Note that this will be significantly more expensive than using `migrate`, especially with large tables, so it should only be used when necessary.
	 */
	recreate() {
		// TODO
	}

	async #ensureIndexesAndConstraintsExist(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		const idxCreationPromises: Promise<void>[] = [];

		for (const {
			columnLikes: [firstColumnLike, ...otherColumnLikes],
			name: idxName,
			type,
		} of this.#secondaryKeys.values()) {
			const doesIdxExist = await adapter.schema.hasIndex({
				name: idxName,
				table: this.name,
				trx,
			});

			if (!doesIdxExist) {
				idxCreationPromises.push(
					adapter.schema.createIndex({
						name: idxName,
						options: {
							multiEntry: type === IdxBuilderTypeEnum.MultiEntry,
							pathData: [
								getFullKeyPathFromColumnLike(firstColumnLike),
								...otherColumnLikes.map(getFullKeyPathFromColumnLike),
							],
							unique: type === IdxBuilderTypeEnum.Uniq,
						},
						table: this.name,
						trx,
					}),
				);
			}
		}

		await Promise.all(idxCreationPromises);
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

	#getColumns(): MapBuilderRecordToColumns<TColumnBuilders>;
	#getColumns() {
		return this.#columnRecord;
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

	/** Returns the underlying table in the adapter
	 *
	 * @internal
	 *
	 * @throws if the underlying table representation in the adapter doesn't exist. Likely if the table's `~init()` method hasn't been called.
	 */
	"~table"(trx: StorageTransaction): StorageTable<this["$inferSelect"]> {
		return trx.table(this.name);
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

					await this.#ensureIndexesAndConstraintsExist(adapter, trx);

					// If no migrations are used, no point in pulling in the migration code.
					if (this.#pendingMigrations.length) {
						if (!migrationExecutor)
							throw new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.InternalError,
								message: "Migration executor required but missing",
							});

						const migratedColumnRecord = await migrationExecutor({
							adapter,
							migrations: this.#pendingMigrations,
							table: this,
							trx,
						});

						// Replace the table's columns
						this.#columnRecord = migratedColumnRecord;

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
}

export function createTable<
	const TName extends string,
	const TColumnBuilders extends Record<string, ColumnBuilder>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	idxCb?: IdxBuilderCb<MapBuilderRecordToColumns<TColumnBuilders>>,
): Table<TName, TColumnBuilders>;
export function createTable(
	name: string,
	columnBuilders: TableColumnBuilderRecord,
	idxCb?: IdxBuilderCb,
): Table {
	return new Table(name, columnBuilders, idxCb);
}
