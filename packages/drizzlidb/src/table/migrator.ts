import type { ValueOf } from "type-fest";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import type { SharedColumnTypeUtil } from "../column/shared/types";
import type { Table } from "./table";
import type { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";

type ColumnReadonlyArray = ReadonlyArray<BaseColumn>;

type MapDependenciesToSelectValues<TDeps extends ColumnReadonlyArray> =
	TDeps extends [
		infer RDep extends BaseColumn,
		...infer ROtherDeps extends ColumnReadonlyArray,
	]
		? [
				ValueOf<RDep["$infer"]["select"]>,
				...MapDependenciesToSelectValues<ROtherDeps>,
			]
		: ValueOf<TDeps[number]["$infer"]["select"]>;

interface MigrationAddColumnDeps<
	TBuilderName extends string = string,
	TBuilder extends BaseColumnBuilder = BaseColumnBuilder,
	TColumns extends ColumnReadonlyArray = readonly [],
> {
	deps?: TColumns;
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

type ColumnBuilderWithRequiredInsert = BaseColumnBuilder<
	string,
	SharedColumnTypeUtil.Mutate.ApplyPatchToState<
		SharedColumnTypeUtil.Shape.BaseColumnState,
		{ insertSurface: { presence: "required" } }
	>
>;

type AddColumnBuildersToMigrationBuilder<
	TTable extends Table,
	TColumnName extends string,
	TBuilderToAdd extends BaseColumnBuilder,
> = TableMigrationBuilder<
	TTable extends Table<infer RTableName, infer RTableColumnBuilders>
		? Table<
				RTableName,
				RTableColumnBuilders & Record<TColumnName, TBuilderToAdd>
			>
		: never
>;

type DropColumnBuildersFromMigrationBuilder<
	TTable extends Table,
	TColumns extends ColumnReadonlyArray,
> = TableMigrationBuilder<
	TTable extends Table<infer RTableName, infer RTableColumnBuilders>
		? Table<RTableName, Omit<RTableColumnBuilders, TColumns[number]["name"]>>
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

	/** 🚨 CANNOT ADD A COLUMN THAT ALREADY EXISTS */
	// add<TColumnName extends keyof TTable["cols"]>(arg: {
	// 	name: TColumnName;
	// 	column: never;
	// 	from?: never;
	// }): never;

	/** Add a column that must have a default initial insert value. */
	add<
		TColumnName extends string,
		TBuilderToAdd extends ColumnBuilderWithRequiredInsert,
		TDeps extends ReadonlyArray<ValueOf<TTable["cols"]>> = readonly [],
	>(arg: {
		/** Column Name */
		name: TColumnName;

		/** Column Builder */
		column: TBuilderToAdd;

		/** What value should initialize the column? */
		from: MigrationAddColumnDeps<TColumnName, TBuilderToAdd, TDeps>;
	}): AddColumnBuildersToMigrationBuilder<TTable, TColumnName, TBuilderToAdd>;

	/** Add a column that can optionally have data inserted. */
	add<
		TColumnName extends string,
		TBuilderToAdd extends ColumnBuilderWithOptionalInsert,
		TDeps extends ReadonlyArray<ValueOf<TTable["cols"]>> = readonly [],
	>(arg: {
		/** Column Name */
		name: TColumnName;

		/** Column Builder */
		column: TBuilderToAdd;

		/** What value should initialize the column? */
		from?: MigrationAddColumnDeps<TColumnName, TBuilderToAdd, TDeps>;
	}): AddColumnBuildersToMigrationBuilder<TTable, TColumnName, TBuilderToAdd>;

	/** Add a column that cannot have any data inserted. */
	add<
		TColumnName extends string,
		TBuilderToAdd extends ColumnBuilderWithNoInsert,
	>(arg: {
		/** Column Name */
		name: TColumnName;

		/** Column Builder */
		column: TBuilderToAdd;
	}): AddColumnBuildersToMigrationBuilder<TTable, TColumnName, TBuilderToAdd>;

	add(arg: MigrationAddColumn) {
		this.#add.push(arg);

		return this;
	}

	/**
	 *
	 * NOTE: It's advisable to chain this AFTER you're done adding the columns you want.
	 */
	drop<TColumnsToDrop extends ReadonlyArray<ValueOf<TTable["cols"]>>>(
		...columns: TColumnsToDrop
	): DropColumnBuildersFromMigrationBuilder<TTable, TColumnsToDrop> {
		this.#drop.push(...columns);

		return this;
	}

	[TableMigrationBuilderBuildKey](): TableMigrationColumnsAddedOrDropped {
		return { add: this.#add, drop: this.#drop };
	}
}
