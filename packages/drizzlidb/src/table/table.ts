/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { Simplify, UnionToIntersection } from "type-fest";
import type { StorageAdapter } from "../adapter/base";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import { NumberColumn } from "../column/number";
import { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";
import { ColumnHelper } from "../column/shared/column-helpers";
import type { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxCallback,
	type TableCompositeIdxObject,
} from "./composite-index-callback";
import {
	TableMigrationBuilder,
	TableMigrationBuilderBuildKey,
	type TableMigrationStagedColumnOperations,
} from "./migration/builder";
import { executeTableMigrations } from "./migration/executor";
import type {
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/column";

/** Normalized column and paths for indexing */
interface ColumnAndPaths {
	column: BaseColumn;
	path?: string[];
}

/** Normalized primary column and path for indexing */
interface PrimaryColumnAndPath {
	column: BaseColumn;
	path?: string;
}

type InferTablePayload<
	TColumns extends TableColumnRecord,
	TMode extends keyof BaseColumn["$infer"],
> = Simplify<UnionToIntersection<TColumns[keyof TColumns]["$infer"][TMode]>>;

const { DuplicatePrimaryKey, PrimaryKeyConflict, InternalError } =
	DrizzlidbErrorCodeEnum;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support compound indexes
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)
// TODO: Add a 3rd generic that represents the new column builder state + migrations, and change the second to represent the initial batch
export class Table<
	const TName extends string = string,
	const TIntialColumnBuilders extends
		TableColumnBuilderRecord = TableColumnBuilderRecord,
	const TColumnBuildersAfterMigrations extends
		TableColumnBuilderRecord = TIntialColumnBuilders,
> {
	declare $infer: {
		insert: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuildersAfterMigrations>,
			"insert"
		>;

		select: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuildersAfterMigrations>,
			"select"
		>;

		update: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuildersAfterMigrations>,
			"update"
		>;
	};

	/** Solely to reduce type repetition */
	private declare _type: {
		intialColumns: MapBuilderRecordToColumns<TIntialColumnBuilders>;
		columnsAfterMigrations: MapBuilderRecordToColumns<TColumnBuildersAfterMigrations>;
	};

	#compositeIdxs: ReadonlyArray<TableCompositeIdxObject> = [];
	#initPromise?: Promise<this>;
	#isInitialized = false;
	/** Metadata tables are special internal tables that store metadata about other tables */
	#isMetadataTable: boolean;
	#migrations: TableMigrationStagedColumnOperations[] = [];

	// Intialize to an empty object since it will be filled up in the constructor
	/** Table columns */
	cols: typeof this._type.intialColumns = {} as never;

	version: number = 1;

	constructor(
		public readonly name: TName,
		columnBuilders: TIntialColumnBuilders,
		compositeIdxCb?: TableCompositeIdxCallback<typeof this._type.intialColumns>,
		isMetadataTable = false,
	) {
		this.#isMetadataTable = isMetadataTable;

		let existingPrimaryIdx:
			| {
					name: string;
					type: ColumnTypeEnum;
			  }
			| undefined;

		for (const key in columnBuilders) {
			// biome-ignore lint/style/noNonNullAssertion: <This is bounded and can never be null>
			const column = columnBuilders[key]![ColumnBuilderHelper.Build](
				this as never,
				key,
			);

			if (column[ColumnHelper.Config].isPrimaryKey) {
				// Enforce a maximum of 1 primary keys
				if (existingPrimaryIdx) {
					throw new DrizzlidbError({
						code: DuplicatePrimaryKey,
						details: {
							column: column.name,
							existingColumn: existingPrimaryIdx.name,
							table: this.name,
						},
						message: `Cannot have more than a single primary key constraint in ${this.name}. Tried to replace column '${existingPrimaryIdx.name}'.`,
					});
				}

				existingPrimaryIdx = {
					name: column.name,
					type: column[ColumnHelper.Type],
				};
			}

			//@ts-expect-error converting column builders to their respective types
			this.cols[key] = column;
		}

		const compositeIdxs =
			compositeIdxCb?.(
				this.cols,
				makeTableCompositeIdxMethods<typeof this._type.intialColumns>(
					this.name,
				),
			) ?? [];

		const compositePrimaryIdxs = compositeIdxs.filter(
			(idx) => idx.type === "primary",
		);

		// Enforce a maximum of 1 composite primary key, since multiple composite primary keys on the same table would conflict with each other and indexedDB semantics
		if (compositePrimaryIdxs.length > 1) {
			const [firstCompositePrimaryIdx = [], ...otherCompositePrimaryIdxs] =
				compositePrimaryIdxs.map((idx) =>
					idx.columns.map((col) => col.column.name),
				);

			throw new DrizzlidbError({
				code: PrimaryKeyConflict,
				details: {
					conflictingColumns: otherCompositePrimaryIdxs.map((cols) =>
						cols.join(", "),
					),
					existingColumn: firstCompositePrimaryIdx.join(", "),
					table: this.name,
				},
				message:
					"Multiple composite primary keys defined. Only a single primary key constraint is allowed per table.",
			});
		}

		// Ensure that a if a composite primary key is created, a non-composite primary key doesn't exist before hand
		if (compositePrimaryIdxs.length === 1 && existingPrimaryIdx) {
			throw new DrizzlidbError({
				code: PrimaryKeyConflict,
				details: {
					// biome-ignore lint/style/noNonNullAssertion: <This can never be nullish since it's checked in the if statement>
					conflictingColumns: compositePrimaryIdxs[0]!.columns.map(
						(col) => col.column.name,
					),
					existingColumn: existingPrimaryIdx.name,
					table: this.name,
				},
				message: `Pre-existing primary key in ${this.name} conflicts with composite key creation.`,
			});
		}

		this.#compositeIdxs = compositeIdxs;
	}

	/**
	 * @returns the primary key column(s) of the table, or `null` if none exists.
	 */
	#getPrimaryKeyConstraint(): PrimaryColumnAndPath | PrimaryColumnAndPath[] {
		for (const columnKey in this.cols) {
			// biome-ignore lint/style/noNonNullAssertion: <This is bounded and can never be nullish>
			const column = this.cols[columnKey]!;
			const columnConfig = column[ColumnHelper.Config];

			if (columnConfig.isPrimaryKey) {
				return { column, path: columnConfig.idxPaths?.[0] };
			}
		}

		const primaryIdx = this.#compositeIdxs.find(
			(idx) => idx.type === "primary",
		);

		if (primaryIdx) {
			return primaryIdx.columns.map((resolvedCol) => ({
				column: resolvedCol.column,
				path: resolvedCol.type === "path" ? resolvedCol.path : undefined,
			}));
		}

		throw new DrizzlidbError({
			code: InternalError,
			message: `No primary key constraint found for table ${this.name}. Every table must have a single primary key constraint.`,
		});
	}

	/** Intializes the underlying table in the adapter and returns it */
	async #createAdapterTable(adapter: StorageAdapter) {
		const primaryKeyConstraint = this.#getPrimaryKeyConstraint();

		if (!primaryKeyConstraint) {
			return adapter.schema.createTable(this.name);
		} else {
			const isConstraintArray = Array.isArray(primaryKeyConstraint);

			// Auto increment is only valid for a single non-composite numeric primary key
			const isAutoIncrement = !!(
				!isConstraintArray &&
				primaryKeyConstraint.column instanceof NumberColumn &&
				primaryKeyConstraint.column[ColumnHelper.Config].isAutoIncrementing
			);

			// Key paths are composed of the column anme and optionally it's path (via dot-notation)
			const keyPath = !isConstraintArray
				? primaryKeyConstraint.path
					? `${primaryKeyConstraint.column.name}.${primaryKeyConstraint.path}`
					: primaryKeyConstraint.column.name
				: primaryKeyConstraint.map(({ column: { name }, path }) =>
						path ? `${name}.${path}` : name,
					);

			return adapter.schema.createTable(
				this.name,
				primaryKeyConstraint
					? { autoIncrement: isAutoIncrement, keyPath }
					: undefined,
			);
		}
	}

	/** Lazy intialization of a table to storage via the adapter.
	 *
	 * Uses the column builders and other provided data to intialize the table, if not present.
	 *
	 * NOTE: For consistency, this must be called only during database upgrades (to abide to indexedDB semantics).
	 *
	 * @throws if the adapter fails to initialize the table in storage, or the table underneath doesn't match the expected schema.
	 * @returns the same table instance
	 */
	async init(
		// TODO: create proper db class type and use it to fetch and store data in the metabale
		db: never,
		adapter: StorageAdapter,
	): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#initPromise) return this.#initPromise;

		this.#initPromise = new Promise<this>((res, rej) =>
			(async () => {
				try {
					const adapterTable =
						(await adapter.schema.getTable(this.name)) ??
						(await this.#createAdapterTable(adapter));

					const versionToMigrateTo = this.#migrations.length + 1;

					const { cols, compositeIdxs } = await executeTableMigrations({
						adapter,
						migrations: this.#migrations,
						table: {
							cols: this.cols,
							compositeIdxs: this.#compositeIdxs,
							name: this.name,
							version: versionToMigrateTo,
						},
					});

					// Replace the table's columns and composite indexes with the migrated ones
					this.cols = cols as never;
					this.#compositeIdxs = compositeIdxs;

					// After a successful migration, we can update the version number of the table and get rid of the migration operations to free up memory since they are no longer needed.
					this.#migrations = [];
					this.version = versionToMigrateTo;
					this.#isInitialized = true;

					res(this);
				} catch (e) {
					rej(e);
				}
			})(),
		);

		return this.#initPromise;
	}

	/** Chainable migrations.
	 *
	 * You can add, drop, or create composite indexes with the provided migration builder from the callback. Within a single migration, operations are carried out in the same order you created them.
	 *
	 * NOTE: Previously created migrations should not be changed! The engine uses the order of migration creation alongisde internal versioning metadata to determine what migrations to run, so changing previous migrations may cause unintended consequences and errors. Just chain a new migration on top of the previous ones instead.
	 */
	migrate<const TMigratedBuilders extends TableColumnBuilderRecord>(
		migrator: (
			/** Chained builder for ergonomically adding or dropping columns. */
			migrator: TableMigrationBuilder<TColumnBuildersAfterMigrations>,
		) => TableMigrationBuilder<TMigratedBuilders>,
	): Table<TName, TIntialColumnBuilders, TMigratedBuilders> {
		const migration = migrator(
			new TableMigrationBuilder<TColumnBuildersAfterMigrations>(),
		);

		this.#migrations.push(migration[TableMigrationBuilderBuildKey]());

		return this as never;
	}
}

export const createTable = <
	const TName extends string,
	const TColumnBuilders extends Record<string, BaseColumnBuilder>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	compositeIdxCbs?: TableCompositeIdxCallback<
		MapBuilderRecordToColumns<TColumnBuilders>
	>,
	isMetadataTable = false,
) =>
	new Table<TName, TColumnBuilders>(
		name,
		columnBuilders,
		compositeIdxCbs,
		isMetadataTable,
	);
