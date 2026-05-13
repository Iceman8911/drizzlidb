import type { ValueOf } from "type-fest";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import type { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";
import type { SharedColumnTypeUtil } from "../column/shared/types";
import type { Table } from "./table";

type ColumnReadonlyArray = ReadonlyArray<BaseColumn>;

type MapDependenciesToSelectValues<TDeps extends ColumnReadonlyArray> =
	TDeps extends readonly [
		infer RDep extends BaseColumn,
		...infer ROtherDeps extends ColumnReadonlyArray,
	]
		? [
				ValueOf<RDep["$infer"]["select"]>,
				...MapDependenciesToSelectValues<ROtherDeps>,
			]
		: readonly [];

interface MigrationAddColumnDeps<
	TBuilderName extends string = string,
	TBuilder extends BaseColumnBuilder = BaseColumnBuilder,
	TColumns extends ColumnReadonlyArray = readonly [],
> {
	/** Same-table column dependencies whose values are required in intiializing the added column. */
	deps?: TColumns;

	/** Callback that will be ran with the required column values (if need be), to produce the initial value. */
	map(
		...args: MapDependenciesToSelectValues<TColumns>
	): ValueOf<
		ColumnBuilderHelper.GetBuiltColumnType<TBuilder, TBuilderName>["insert"]
	>;
}

interface MigrationAddColumn {
	column: BaseColumnBuilder;
	from?: MigrationAddColumnDeps;
	name: string;
}

type MigrationDropColumn = BaseColumn[];

/** For computed, generated, etc columns that'd make no sense to have a given input. */
type ColumnBuilderWithNoInsert = BaseColumnBuilder<
	string,
	SharedColumnTypeUtil.Mutate.ApplyPatchToState<
		SharedColumnTypeUtil.Shape.BaseColumnState,
		{ insertSurface: { presence: "removed" } }
	>
>;

/** For columns that have a default insert value of some kind. */
type ColumnBuilderWithOptionalInsert = BaseColumnBuilder<
	string,
	SharedColumnTypeUtil.Mutate.ApplyPatchToState<
		SharedColumnTypeUtil.Shape.BaseColumnState,
		{ insertSurface: { presence: "optional" } }
	>
>;

type AddColumnBuildersToMigrationBuilder<
	TTable extends Table,
	TColumnName extends string,
	TBuilderToAdd extends BaseColumnBuilder,
> = TableMigrationBuilder<
	TTable extends Table<
		infer RTableName,
		infer RTableColumnBuilders,
		infer RMigratedTableColumnBuilders
	>
		? Table<
				RTableName,
				RTableColumnBuilders,
				RMigratedTableColumnBuilders & Record<TColumnName, TBuilderToAdd>
			>
		: never
>;

type DropColumnBuildersFromMigrationBuilder<
	TTable extends Table,
	TColumns extends ColumnReadonlyArray,
> = TableMigrationBuilder<
	TTable extends Table<
		infer RTableName,
		infer RInitialTableColumnBuilders,
		infer RMigratedTableColumnBuilders
	>
		? Table<
				RTableName,
				RInitialTableColumnBuilders,
				Omit<RMigratedTableColumnBuilders, TColumns[number]["name"]>
			>
		: never
>;

export interface TableMigrationColumnsAddedOrDropped {
	/** Columns to add */
	add: ReadonlyArray<MigrationAddColumn>;

	/** Columns to drop */
	drop: ColumnReadonlyArray;
}

export const TableMigrationBuilderBuildKey = Symbol();

/** To make migrations more ergonomic. */
export class TableMigrationBuilder<const TTable extends Table> {
	/** Columns to add */
	#add: MigrationAddColumn[] = [];

	/** Columns to drop */
	#drop: MigrationDropColumn = [];

	/** Add a new column.
	 *
	 * NOTE: Don't try to overwrite a column directly. Instead, drop it first and re-add it, or if you need it's data, create a new dummy column based off the old one, drop the old one, and re-add it with using the dummy one's data.
	 */
	add<
		const TColumnName extends string,
		const TBuilderToAdd extends BaseColumnBuilder,
		const TDeps extends ReadonlyArray<ValueOf<TTable["cols"]>> = readonly [],
	>(
		arg: {
			/** Column Name */
			name: TColumnName extends keyof TTable["cols"] ? never : TColumnName;

			/** Column Builder */
			column: TColumnName extends keyof TTable["cols"] ? never : TBuilderToAdd;
		} & (TBuilderToAdd extends ColumnBuilderWithNoInsert
			? // biome-ignore lint/complexity/noBannedTypes: <Need a way to represent an empty object>
				{}
			: TBuilderToAdd extends ColumnBuilderWithOptionalInsert
				? {
						/** What value should initialize the column? */
						from?: MigrationAddColumnDeps<TColumnName, TBuilderToAdd, TDeps>;
					}
				: {
						/** What value should initialize the column? */
						from: MigrationAddColumnDeps<TColumnName, TBuilderToAdd, TDeps>;
					}),
	): AddColumnBuildersToMigrationBuilder<TTable, TColumnName, TBuilderToAdd> {
		this.#add.push(arg as MigrationAddColumn);

		return this;
	}

	/**
	 *
	 * NOTE: It's advisable to chain this AFTER you're done adding the columns you want.
	 */
	drop<const TColumnsToDrop extends ReadonlyArray<ValueOf<TTable["cols"]>>>(
		...columns: TColumnsToDrop
	): DropColumnBuildersFromMigrationBuilder<TTable, TColumnsToDrop> {
		this.#drop.push(...columns);

		return this;
	}

	[TableMigrationBuilderBuildKey](): TableMigrationColumnsAddedOrDropped {
		return { add: this.#add, drop: this.#drop };
	}
}
