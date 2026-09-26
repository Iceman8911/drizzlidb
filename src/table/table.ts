/** biome-ignore-all lint/suspicious/noExplicitAny: <due to funky inference with the heavily generic builder, `any` is required to quench It> */

import type { IsEqual, UnionLength } from "type-fest";
import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { SerialColumn } from "@/column/serial";
import type { ColumnLike } from "@/column/shared/column-like";
import { ColumnBuilderComputedCallbackArgBuilder } from "@/column/shared/computed";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import { ColumnCostEnum } from "@/shared/column";
import type { AtLeastOne, JoinUnion } from "@/shared/types/util";
import {
	type Column,
	type ColumnBuilder,
	type ColumnLikeId,
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
	getIdFromColumnLike,
} from "./../column/base";
import { createInvalidSchemaError } from "../shared/error";
import {
	type AnyIdxBuilderResult,
	type ExtractStringFromIdxName,
	type GetBuiltIdxType,
	IDX_BUILDER_INITIALIZERS,
	type IdxBuilder,
	type IdxBuilderCallback,
	IdxBuilderTypeEnum,
	type IdxName,
	type PrimaryKeyBuilderResult,
	type SecondaryKeyBuilderResult,
	type SecondaryKeyRecord,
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

const assertAcyclicComputedColumns = (
	column: Column,
	tableName: string,
	visiting = new Set<Column>(),
	done = new Set<Column>(),
): void => {
	const computation = column["~cfg"].computation;

	if (computation?.state !== "resolved") return;

	if (done.has(column)) return;

	if (visiting.has(column))
		throw createInvalidSchemaError(
			`Circular computation dependency involving column '${column.name}' in table '${tableName}'`,
		);

	visiting.add(column);
	for (const dep of computation.config.deps)
		assertAcyclicComputedColumns(dep, tableName, visiting, done);
	visiting.delete(column);
	done.add(column);
};

/** Maps can't be made as typesafe as records as easily in typescript, so this is a workaround */
interface SecondaryKeyReadonlyMap<
	TSecondaryKeyRecord extends SecondaryKeyRecord,
	// Cached helpers
	TAnyKey extends string = keyof TSecondaryKeyRecord & string,
	TAnyValue extends SecondaryKeyBuilderResult = TSecondaryKeyRecord[TAnyKey],
> extends ReadonlyMap<TAnyKey, TAnyValue> {
	get<TKey extends TAnyKey>(key: TKey): TSecondaryKeyRecord[TKey];
	get(key: string): TAnyValue | undefined;

	has<TKey extends TAnyKey>(key: TKey): true;
	has(key: string): boolean;

	readonly size: UnionLength<TAnyValue>;
}

export const MIN_TABLE_VERSION = 1;

export interface DrizzlidbTableOptions {
	/** If `true`, hashes for migrations are enabled and verified before application.
	 *
	 * NOTE: When toggling from:
	 * - `true` / `false` to `false`, the hashes are cleared and no verification occurs (so more efficient if you're really sure not to accidentally mess up old migrations!)
	 * - `false` to `true`, your migrations are implicitly trusted to be correct, and are used as the baseline to regenerate all the hashes. This will likely be more intensive since it has to generate them all again
	 * - `true` to `true`, old migrations will be always verified, and if new ones are added, those are hashed and combined too
	 *
	 * NOTE: Due to conservative limitations, functions are the hardest to determine stable hashes for, so multiple semantically-different functions may still generate the same hash.
	 *
	 * NOTE: Hash verification covers structural / schema-shape changes (type, nullability, presence of keys) and operation additions / removals / reorderings. It does NOT detect changes to callback function bodies (transforms, backfiller logic, computations, codecs, validators, defaults), since functions are intentionally hashed by arity only (best-effort).
	 *
	 * NOTE: Auto-generated index names are not included in hashes.
	 *
	 * @default true
	 */
	readonly verifyMigrations: boolean;
}

const DEFAULT_TABLE_OPTIONS = {
	verifyMigrations: true,
} as const satisfies DrizzlidbTableOptions;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)

/** Stores the static schema for a table; the columns, indexes and migrations that add or drop either */
export abstract class Table<
	const TName extends string = string,
	const TColumnBuilderRecord extends TableColumnBuilderRecord = any,
	const TColumnRecord extends TableColumnRecord = any,
	const TPrimaryKey extends PrimaryKeyBuilderResult = PrimaryKeyBuilderResult,
	const TSecondaryKeyRecord extends SecondaryKeyRecord = SecondaryKeyRecord,
> {
	declare $inferInsert: InferTableColumnRecordType<this["columns"], "insert">;

	declare $inferPrimaryKey: TPrimaryKey;

	declare $inferSecondaryKeyRecord: TSecondaryKeyRecord;

	declare $inferSelect: InferTableColumnRecordType<this["columns"], "select">;

	declare $inferUpdate: InferTableColumnRecordType<this["columns"], "update">;

	private columnRecord_: TableColumnRecord;
	/** Keyed by the column name */
	private columnToKeys_: ReadonlyMap<
		ColumnLikeId,
		ReadonlyArray<AnyIdxBuilderResult>
	>;
	private initializationPromise_?: Promise<this>;
	private isInitialized_ = false;
	private secondaryKeyMap_: ReadonlyMap<IdxName, SecondaryKeyBuilderResult>;
	private name_: TName;
	private readonly options_: DrizzlidbTableOptions;
	private pendingMigrations_: Migration[] = [];
	private primaryKey_: PrimaryKeyBuilderResult;
	private primaryKeyColumnNames_: ReadonlySet<string>;
	/** Updated after migrations are ran */
	private version_ = MIN_TABLE_VERSION;

	constructor(
		name: TName,
		columnBuilders: TableColumnBuilderRecord,
		idxCb?: IdxBuilderCallback,
		options: DrizzlidbTableOptions = DEFAULT_TABLE_OPTIONS,
	) {
		this.name_ = name;
		this.options_ = options;

		const columnRecord = this.processColumnBuilders_(columnBuilders);

		this.columnRecord_ = columnRecord;

		const idxBuilders = idxCb?.(columnRecord, IDX_BUILDER_INITIALIZERS) ?? [];

		const { sks, pk } = this.processIndexesAndConstraints_(idxBuilders);

		this.secondaryKeyMap_ = sks;
		this.primaryKey_ = pk;

		const pkColumnNames = new Set<string>();
		for (const columnLike of this.primaryKey_.columnLikes) {
			pkColumnNames.add(getColumnFromColumnLike(columnLike).name);
		}
		this.primaryKeyColumnNames_ = pkColumnNames;

		this.columnToKeys_ = this.getColumnToKeysMapping_(pk, ...sks.values());
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations
	 *
	 * Alias of `columns`
	 */
	get c(): this["columns"] {
		return this.getColumns_();
	}

	/** A record containing the columns; both those icnluded in the upfront definition, and those created or dropped during migrations or table recreations */
	get columns(): TColumnRecord {
		return this.getColumns_();
	}

	get name(): TName {
		return this.name_;
	}

	/** Readonly accessor for the table's primary key */
	get pk(): Readonly<TPrimaryKey> {
		return this.primaryKey_ as TPrimaryKey;
	}

	/** Readonly accessor for the table's secondary-key map. */
	get skMap(): SecondaryKeyReadonlyMap<TSecondaryKeyRecord> {
		return this.secondaryKeyMap_ as never;
	}

	get version(): number {
		return this.version_;
	}

	// TODO: Make this more type-safe
	/**
	 *
	 * @param columnThing Either a column, column + key path, or the column name
	 * @returns A readonly array containing all the indexes that said column is a part of
	 */
	keysFor(
		columnThing: ColumnLike | string,
	): ReadonlyArray<AnyIdxBuilderResult> {
		let columnLikeId: ColumnLikeId;

		if (typeof columnThing === "string") {
			const targetColumn = this.columnRecord_[columnThing];

			if (!targetColumn) return [];

			columnLikeId = getIdFromColumnLike(targetColumn);
		} else columnLikeId = getIdFromColumnLike(columnThing);

		return this.columnToKeys_.get(columnLikeId) ?? [];
	}

	/** Chainable migrations.
	 *
	 * You can add, drop, or create columns / indexes with the provided migration builder from the callback. Within a single migration, operations are carried out in the same order you created them.
	 *
	 * Adding or removing primary key constraints is not allowed since it requires a full table rebuild (which is out-of-scope for this method), and will throw runtime errors. Use `.recreate()` for such
	 *
	 * NOTE: Previously created migrations should not be changed! The engine uses the order of migration creation alongisde internal versioning metadata to determine what migrations to run, so changing previous migrations may cause unintended consequences and errors. Just chain a new migration on top of the previous ones instead.
	 */
	migrate<
		const TMigratedColumns extends TableColumnRecord,
		const TMigratedSecondaryKeyRecord extends SecondaryKeyRecord,
	>(
		migrator: (
			migrator: MigrationBuilder<
				TColumnRecord,
				TPrimaryKey,
				TSecondaryKeyRecord
			>,
		) => MigrationBuilder<
			TMigratedColumns,
			TPrimaryKey,
			TMigratedSecondaryKeyRecord
		>,
	): Table<
		TName,
		TColumnBuilderRecord,
		TMigratedColumns,
		TPrimaryKey,
		TMigratedSecondaryKeyRecord
	> {
		const migration = migrator(
			new MigrationBuilder(this, this.primaryKeyColumnNames_),
		);

		this.pendingMigrations_.push(migration["~build"]());

		return this as never;
	}

	/**
	 * Recreates the entire table from scratch. This is useful for when you want to make breaking changes to the table schema, such as changing primary key constraints, that are not supported by the `.migrate()` method, while additionally allowing you to map the data from the old schema to the new one within the callback. Note that this will be significantly more expensive than using `migrate`, especially with large tables, so it should only be used when necessary.
	 */
	recreate() {
		// TODO
	}

	toString(): string {
		return this.name;
	}

	private get computedColumns_(): ReadonlyArray<Column> {
		const computedColumns: Column[] = [];

		for (const key in this.columnRecord_) {
			// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
			const column = this.columnRecord_[key]!;

			if (column["~cfg"].computation) {
				computedColumns.push(column);
			}
		}

		return computedColumns;
	}

	private async ensureTableSchemaExists_(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		if (await adapter.schema.hasTable({ name: this.name, trx })) return;

		const [firstColumnLike, ...otherColumnLikes] = this.primaryKey_.columnLikes;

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

	private getColumns_(): TColumnRecord;
	private getColumns_() {
		return this.columnRecord_;
	}

	private getColumnToKeysMapping_(
		...idxs: ReadonlyArray<AnyIdxBuilderResult>
	): ReadonlyMap<ColumnLikeId, ReadonlyArray<AnyIdxBuilderResult>> {
		const mapping = new Map<ColumnLikeId, ReadonlyArray<AnyIdxBuilderResult>>();

		for (const idx of idxs) {
			for (const columnLike of idx.columnLikes) {
				const columnLikeId = getIdFromColumnLike(columnLike);

				mapping.set(
					columnLikeId,
					(mapping.get(columnLikeId) ?? []).concat(idx),
				);
			}
		}

		return mapping;
	}

	private processColumnBuilders_(
		builders: TableColumnBuilderRecord,
	): TableColumnRecord {
		const builtColumns: TableColumnRecord = {};
		const builtComputedColumns: Column[] = [];

		let foundSerialPkColumn: SerialColumn | undefined;

		for (const key in builders) {
			// biome-ignore lint/style/noNonNullAssertion: <Bounded iteration so cannot be undefined>
			const builtColumn = builders[key]!["~build"](this, key);

			if (builtColumn instanceof SerialColumn) {
				if (foundSerialPkColumn)
					throw createInvalidSchemaError(
						`Cannot have more than one serial column since it serves as a primary key. Already have '${foundSerialPkColumn.name}'. Got '${builtColumn.name}'`,
					);

				foundSerialPkColumn = builtColumn;
			}

			builtColumns[key] = builtColumn;

			if (builtColumn["~cfg"].computation) {
				builtComputedColumns.push(builtColumn);
			}
		}

		return builtColumns;
	}

	/** MUTATES THEM INPLACE */
	private processColumnComputations_(
		computedColumns: ReadonlyArray<Column>,
	): void {
		// Don't pay the cost of this method if there are no computed columns to process
		if (!computedColumns.length) return;

		// Phase 1: resolve all pending computations
		for (const column of computedColumns) {
			const columnComputation = column["~cfg"].computation;

			if (columnComputation?.state === "pending") {
				// To combat ts issues, we obtain the computation from the mutated internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
				const builder = new ColumnBuilderComputedCallbackArgBuilder();

				columnComputation.cb(builder);

				const resolvedComputationConfig =
					ColumnBuilderComputedCallbackArgBuilder.build_(builder);

				// Verify that the dependency columns are all present in the table's column record and not circularly dependent on each other
				for (const dep of resolvedComputationConfig.deps) {
					if (dep.table.name_ !== this.name_)
						throw createInvalidSchemaError(
							`Column '${column.name}' has a computation that depends on column '${dep.name}' from table '${dep.table.name}', but the computation is being added to table '${this.name}'`,
						);
				}

				column["~cfg"].computation = {
					config: resolvedComputationConfig,
					state: "resolved",
				};
			}
		}

		// Phase 2: detect cycles on the resolved computations

		for (const column of computedColumns)
			assertAcyclicComputedColumns(column, this.name_);

		return;
	}

	private processIndexesAndConstraints_(idxs: ReadonlyArray<IdxBuilder>): {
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

				existingPkConstraint = builtIdxData;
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
				"A primary key was not supplied but is required",
			);

		return { pk: existingPkConstraint, sks: secondaryKeys };
	}

	private async startInitialization_(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor?: typeof executeMigrations,
	): Promise<this> {
		await this.ensureTableSchemaExists_(adapter, trx);

		await ensureIndexesAndConstraintsExist({
			adapter,
			secondaryKeys: this.secondaryKeyMap_.values(),
			table: this.name_,
			trx,
		});

		// If migrations exist, this will be defined
		if (migrationExecutor) {
			const {
				columnRecord_: migratedColumnRecord,
				secondaryKeyMap_: migratedSecondaryKeyMap,
				version_: updatedVersion,
			} = await migrationExecutor({
				adapter_: adapter,
				migrations_: this.pendingMigrations_,
				primaryKey_: this.primaryKey_,
				secondaryKeyMap_: this.secondaryKeyMap_,
				table_: this,
				trx_: trx,
				verifyHash_: this.options_.verifyMigrations,
			});

			// Update the table's columns, secondary keys, and version. The key map is rebuilt so `keysFor` reflects post-migration reality.
			this.columnRecord_ = migratedColumnRecord;
			this.secondaryKeyMap_ = migratedSecondaryKeyMap;
			this.columnToKeys_ = this.getColumnToKeysMapping_(
				this.primaryKey_,
				...migratedSecondaryKeyMap.values(),
			);
			this.version_ = updatedVersion;

			// After a successful migration, no need for keeping the migration details
			this.pendingMigrations_ = [];

			// Resolve the computed columns since the column record may have been changed by migrations
			this.processColumnComputations_(this.computedColumns_);
		}

		this.isInitialized_ = true;

		return this;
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
		if (this.isInitialized_) return this;

		if (this.initializationPromise_) return this.initializationPromise_;

		// Resolve the computed columns at the start
		this.processColumnComputations_(this.computedColumns_);

		this.initializationPromise_ = this.startInitialization_(
			adapter,
			trx,
			migrationExecutor,
		);

		return this.initializationPromise_;
	}

	/**
	 * @returns `true` if the table needs to be migrated.
	 * @internal
	 */
	get "~needsMigration"(): boolean {
		return !!this.pendingMigrations_.length;
	}

	/**
	 * Returns the pending migrations for this table. These are the migrations that have been added via `.migrate()` but have not yet been executed.
	 *
	 * NOTE: This will return an empty array after the `"~init"` method has been called and the migrations have been executed.
	 *
	 *  @internal
	 */
	get "~pendingMigrations"(): ReadonlyArray<Migration> {
		return this.pendingMigrations_;
	}

	get "~pendingVersion"(): number {
		return MIN_TABLE_VERSION + this.pendingMigrations_.length;
	}

	/** Total cost of all columns in the table's schema */
	get "~cost"(): number {
		const { columnRecord_ } = this;
		let count = ColumnCostEnum.None;

		for (const columnName in columnRecord_) {
			// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
			count += columnRecord_[columnName]!["~cost"];
		}

		return count;
	}
}

type IdxBuilderResults = ReadonlyArray<AnyIdxBuilderResult>;
type PrimaryKeyBuilderResults = ReadonlyArray<PrimaryKeyBuilderResult>;
type SecondaryKeyBuilderResults = ReadonlyArray<SecondaryKeyBuilderResult>;
type ExtractAllPrimaryKeysFromBuiltIdxs<TBuiltIdxs extends IdxBuilderResults> =
	TBuiltIdxs extends readonly [
		infer RFirstBuiltIdx extends AnyIdxBuilderResult,
		...infer ROtherBuiltIdxs extends IdxBuilderResults,
	]
		? RFirstBuiltIdx extends PrimaryKeyBuilderResult
			? readonly [
					RFirstBuiltIdx,
					...ExtractAllPrimaryKeysFromBuiltIdxs<ROtherBuiltIdxs>,
				]
			: ExtractAllPrimaryKeysFromBuiltIdxs<ROtherBuiltIdxs>
		: readonly [];

type DoesAnyPrimaryKeyExist<TPrimaryKeyCount extends number> =
	TPrimaryKeyCount extends 0 ? false : true;

type PrimaryKeyDoesNotExistError =
	CreateDrizzlidbErrorMessage<"A primary key is required. Use '.pk().on(...)' or '.primaryKey().on(...)' from the second argument in the index callback (which itself is the third argument for the 'createTable()' function.">;

type DoesOnePrimaryKeyExist<TPrimaryKeyCount extends number> =
	TPrimaryKeyCount extends 1 ? true : false;

type TooManyPrimaryKeysExistError<TPrimaryKeyCount extends number> =
	CreateDrizzlidbErrorMessage<`Only one primary key is allowed, but got '${TPrimaryKeyCount}' keys. Remove excess '.pk().on(...)' or '.primaryKey().on(...)' from the result of the index callback (which itself is the third argument for the 'createTable()' function.`>;

type ExtractAllSecondaryKeysFromBuiltIdxsAsArray<
	TBuiltIdxs extends IdxBuilderResults,
> = TBuiltIdxs extends readonly [
	infer RFirstBuiltIdx extends AnyIdxBuilderResult,
	...infer ROtherBuiltIdxs extends IdxBuilderResults,
]
	? RFirstBuiltIdx extends SecondaryKeyBuilderResult
		? readonly [
				RFirstBuiltIdx,
				...ExtractAllSecondaryKeysFromBuiltIdxsAsArray<ROtherBuiltIdxs>,
			]
		: ExtractAllSecondaryKeysFromBuiltIdxsAsArray<ROtherBuiltIdxs>
	: readonly [];

type ExtractAllSecondaryKeysFromBuiltIdxsAsRecord<
	TSecondaryKeys extends SecondaryKeyBuilderResults,
> = {
	[TSecondaryKey in TSecondaryKeys[number] as TSecondaryKey extends SecondaryKeyBuilderResult
		? ExtractStringFromIdxName<TSecondaryKey["name"]>
		: never]: TSecondaryKey;
};

/** If the raw array has the same size with the cleaned up record, then it means we have no duplicates.
 *
 * NOTE: Uniqueness is checked by name
 */
type AreAllSecondaryKeysUniquelyNamed<
	TKeys extends SecondaryKeyBuilderResults,
> = IsEqual<TKeys["length"], UnionLength<TKeys[number]["name"]>>;

type DuplicateSecondaryKeyErrorMessage<
	TKeys extends SecondaryKeyBuilderResults,
> =
	CreateDrizzlidbErrorMessage<`Multiple secondary keys share the same name. Found '${UnionLength<TKeys[number]["name"]>}' unique name(s). Expected '${TKeys["length"]}'. The index names are '${JoinUnion<TKeys[number]["name"]>}'`>;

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
	const TIdxBuilders extends AtLeastOne<IdxBuilder>,
	//
	// Cached generics
	const TBuiltIdxs extends IdxBuilderResults = {
		[K in keyof TIdxBuilders]: GetBuiltIdxType<TIdxBuilders[K]>;
	},
	const TAllPrimaryKeys extends
		PrimaryKeyBuilderResults = ExtractAllPrimaryKeysFromBuiltIdxs<TBuiltIdxs>,
	const TNumberOfPrimaryKeys extends number = TAllPrimaryKeys["length"],
	const TAnyPrimaryKey extends
		PrimaryKeyBuilderResult = TAllPrimaryKeys[number],
	const TAllSecondaryKeys extends
		SecondaryKeyBuilderResults = ExtractAllSecondaryKeysFromBuiltIdxsAsArray<TBuiltIdxs>,
	const TSecondaryKeysAsRecord extends
		SecondaryKeyRecord = ExtractAllSecondaryKeysFromBuiltIdxsAsRecord<TAllSecondaryKeys>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	idxCb: IdxBuilderCallback<
		MapColumnBuilderToColumns<TColumnBuilders, TName>,
		TIdxBuilders
	>,
	options: Partial<DrizzlidbTableOptions> = {},
): DoesAnyPrimaryKeyExist<TNumberOfPrimaryKeys> extends true
	? DoesOnePrimaryKeyExist<TNumberOfPrimaryKeys> extends true
		? AreAllSecondaryKeysUniquelyNamed<TAllSecondaryKeys> extends true
			? Table<
					TName,
					TColumnBuilders,
					MapColumnBuilderToColumns<TColumnBuilders, TName>,
					TAnyPrimaryKey,
					TSecondaryKeysAsRecord
				>
			: DuplicateSecondaryKeyErrorMessage<TAllSecondaryKeys>
		: TooManyPrimaryKeysExistError<TNumberOfPrimaryKeys>
	: PrimaryKeyDoesNotExistError {
	//@ts-expect-error The class is abstract solely cus I never want to instantiate it directly, but this function is the only way to do so, so it's safe to quash the error
	return new Table(name, columnBuilders, idxCb as never, {
		...DEFAULT_TABLE_OPTIONS,
		...options,
	}) as never;
}
