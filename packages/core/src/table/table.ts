/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
// biome-ignore-all lint/suspicious/noExplicitAny: <Something about invarinace with the `.migrate()` method>

import type {
	StorageAdapter,
	StorageSchemaIndexLikeOptions,
	StorageTable,
	StorageTransaction,
} from "@repo/adapter/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ColumnTypeEnum } from "@repo/shared/column";
import { SerialColumn } from "../../../column/serial";
import type { Column, ColumnBuilder, ColumnId } from "./../column/base";
import { NumberColumn } from "./../column/number";
import { ColumnIndexTypeEnum } from "../column/shared/enum";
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
	type IdxBuilderResult,
	IdxBuilderTypeEnum,
	type PrimaryKeyBuilderResult,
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
	const TColumnBuilders extends TableColumnBuilderRecord = any,
> {
	declare $inferInsert: InferTableColumnRecordType<
		MapBuilderRecordToColumns<TColumnBuilders>,
		"insert"
	>;

	declare $inferSelect: InferTableColumnRecordType<
		MapBuilderRecordToColumns<TColumnBuilders>,
		"select"
	>;

	declare $inferUpdate: InferTableColumnRecordType<
		MapBuilderRecordToColumns<TColumnBuilders>,
		"update"
	>;

	/** Solely to reduce type repetition */
	private declare _: {
		cols: MapBuilderRecordToColumns<TColumnBuilders>;
	};

	#columnRecord: TableColumnRecord;
	#idxBuilderResult: ReadonlyArray<IdxBuilderResult>;

	#initPromise?: Promise<this>;
	#isInitialized = false;
	/** This is an array of promises so i can lazyload the migration builder code */
	#migrations: MigrationAnyColumnOperations[] = [];

	#primaryKey: PrimaryKeyBuilderResult;

	constructor(
		public readonly name: string,
		columnBuilders: TableColumnBuilderRecord,
		idxCb?: IdxBuilderCb,
	) {
		const cols = this.#processColumnBuilders(columnBuilders);

		this.#columnRecord = cols;

		const idxBuilders = idxCb?.(cols, IDX_BUILDER_INITIALIZERS) ?? [];

		const { idxs, pk } = this.#processIndexesAndConstraints(idxBuilders);

		this.#idxBuilderResult = idxs;
		this.#primaryKey = pk;
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations
	 *
	 * Alias of `columns`
	 */
	get c(): typeof this._.cols {
		return this.#getColumns();
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations */
	get columns(): typeof this._.cols {
		return this.#getColumns();
	}

	/** Returns the intended version number based off the amount of migrations */
	get version() {
		return this.#migrations.length + 1;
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
	): Table<TMigratedBuilders> {
		const migration = migrator(new MigrationBuilder<TColumnBuilders>());

		this.#migrations.push(migration["~build"]());

		return this as Table;
	}

	/**
	 * Recreates the entire table from scratch. This is useful for when you want to make breaking changes to the table schema, such as changing primary key constraints, that are not supported by the `.migrate()` method, while additionally allowing you to map the data from the old schema to the new one within the callback. Note that this will be significantly more expensive than using `migrate`, especially with large tables, so it should only be used when necessary.
	 */
	recreate() {
		// TODO
	}

	#getColumns(): typeof this._.cols;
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

	#createConstraintViolationError(
		message: string,
		baseCols: ReadonlyArray<Column>,
		conflictingCols: ReadonlyArray<Column>,
	) {
		return new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.ConstraintViolation,
			details: {
				column: {
					base: baseCols.map(String),
					conflicts: conflictingCols.map(String),
				},
				kind: "primary-key",
				table: this.name,
			},
			message,
		});
	}

	#processIndexesAndConstraints(idxs: ReadonlyArray<IdxBuilder>): {
		idxs: ReadonlyArray<IdxBuilderResult>;
		pk: PrimaryKeyBuilderResult;
	} {
		let existingPkConstraint: PrimaryKeyBuilderResult | undefined;

		const results: IdxBuilderResult[] = [];

		for (const idx of idxs) {
			const builtIdxData = idx["~build"]();

			if (builtIdxData.type === IdxBuilderTypeEnum.PK) {
				if (existingPkConstraint)
					throw createInvalidSchemaError(
						`Cannot have more than one primary key. Already have '${existingPkConstraint.columnLikes.join(", ")}'. Got '${builtIdxData.columnLikes.join(", ")}'`,
					);

				existingPkConstraint = { ...builtIdxData, type: IdxBuilderTypeEnum.PK };
			}

			results.push(builtIdxData);
		}

		if (!existingPkConstraint)
			throw createInvalidSchemaError(
				"A primary key was no supplied but is required",
			);

		return { idxs: results, pk: existingPkConstraint };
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
					await this.#ensureAdapterTableExists(adapter, trx);

					await this.#ensureAdapterIndexes(adapter, trx);

					// If no migrations are used, no point in pulling in the migration code.
					if (this.#migrations.length) {
						if (!migrationExecutor)
							throw new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.InternalError,
								message: "Migration executor required but missing",
							});

						const migratedColumnRecord: TableColumnRecord =
							await migrationExecutor({
								adapter,
								migrations: this.#migrations,
								table: this,
								trx,
							});

						// Replace the table's columns
						this.columns = migratedColumnRecord as never;

						// After a successful migration, we can update the version number of the table and get rid of the migration operations to free up memory since they are no longer needed.
						this.#migrations = [];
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
	const TColumnBuilders extends Record<string, ColumnBuilder>,
>(
	name: string,
	columnBuilders: TColumnBuilders,
	idxCb?: IdxBuilderCb<MapBuilderRecordToColumns<TColumnBuilders>>,
): Table<TColumnBuilders>;
export function createTable(
	name: string,
	columnBuilders: TableColumnBuilderRecord,
	idxCb?: IdxBuilderCb,
): Table {
	return new Table(name, columnBuilders, idxCb);
}
