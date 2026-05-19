/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { Simplify, UnionToIntersection } from "type-fest";
import type { StorageAdapter } from "../adapter/base";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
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
	type TableMigrationColumnsAddedOrDropped,
} from "./migrator";
import type {
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/column";

type InferTablePayload<
	TColumns extends TableColumnRecord,
	TMode extends keyof BaseColumn["$infer"],
> = Simplify<UnionToIntersection<TColumns[keyof TColumns]["$infer"][TMode]>>;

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
	#migrations: TableMigrationColumnsAddedOrDropped[] = [];

	readonly #version: number = 1;

	// Intialize to an empty object since it will be filled up in the constructor
	/** Table columns */
	cols: typeof this._type.intialColumns = {} as never;

	constructor(
		public readonly name: TName,
		columnBuilders: TIntialColumnBuilders,
		compositeIdxCb?: TableCompositeIdxCallback<typeof this._type.intialColumns>,
	) {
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
				makeTableCompositeIdxMethods<typeof this._type.intialColumns>(),
			) ?? [];

		// Ensure that a if a composite primary key is created, a non-composite primary key doesn't exist before hand
		if (
			compositeIdxs.some((val) => val.type === "primary") &&
			existingPrimaryIdx
		) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.SchemaInvalid,
				details: existingPrimaryIdx,
				message:
					"Pre-existing primary key conflicts with composite key creation.",
			});
		}

		this.#compositeIdxs = compositeIdxs;
	}

	async export() {}

	async import() {}

	/** Lazy intialization of a table to storage via the adapter.
	 *
	 * Uses the column builders and other provided data to intialize the table, if not present.
	 *
	 * For consistency, this method does not perform migrations created via the `.migrate()` method. Those are instead carried out when the db itself if initialized and upgraded.
	 *
	 * @throws if the adapter fails to initialize the table in storage, or the table underneath doesn't match the expected schema.
	 * @returns the same table instance
	 */
	async init(adapter: StorageAdapter): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#initPromise) return this.#initPromise;

		this.#initPromise = new Promise<this>((res, rej) => {
			res(this);
		});

		return this.#initPromise;
	}

	/** Chainable migrations.
	 *
	 * @returns a new table instance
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
) => new Table<TName, TColumnBuilders>(name, columnBuilders, compositeIdxCbs);
