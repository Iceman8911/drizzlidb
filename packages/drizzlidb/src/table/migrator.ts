/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */
import type { AndAll, ValueOf } from "type-fest";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import type { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";
import type { SharedColumnTypeUtil } from "../column/shared/types";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { Not } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/column";

type ColumnReadonlyArray = ReadonlyArray<BaseColumn>;

type ConvertColumnRecordToReadonlyArray<TColumns extends TableColumnRecord> =
	ReadonlyArray<ValueOf<TColumns>>;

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

type MigrationInsertValue<
	TBuilderName extends string,
	TBuilder extends BaseColumnBuilder,
> = ValueOf<
	ColumnBuilderHelper.GetBuiltColumnType<TBuilder, TBuilderName>["insert"]
>;

/** Due to typescript limitations a helper must be used to preserve inference between sibling props */
type MigrationFromObject<
	TBuilderName extends string = string,
	TBuilder extends BaseColumnBuilder = BaseColumnBuilder,
	TSourceColumns extends TableColumnRecord = TableColumnRecord,
	TDeps extends
		ConvertColumnRecordToReadonlyArray<TSourceColumns> = ConvertColumnRecordToReadonlyArray<TSourceColumns>,
> = {
	/** Column dependencies whose underlying values are needed to intialize the added column. */
	deps?: TDeps;

	/** Mapper method that produces the actual initial column value based off the given dependencies (if available) */
	map: (
		...values: MapDependenciesToSelectValues<TDeps>
	) => MigrationInsertValue<TBuilderName, TBuilder>;
};

interface MigrationAddColumnReturnObject<
	TColumnName extends string = string,
	TBuilder extends BaseColumnBuilder = BaseColumnBuilder,
> {
	column: TBuilder;
	from?: MigrationFromObject;
	name: TColumnName;
}

type MigrationAddColumn = (
	sourceColums: TableColumnRecord,
) => MigrationAddColumnReturnObject;

type MigrationDropColumn = (
	sourceColumns: TableColumnRecord,
) => ReadonlyArray<BaseColumn>;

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
	TColumnBuilders extends TableColumnBuilderRecord,
	TColumnName extends string,
	TBuilderToAdd extends BaseColumnBuilder,
> = TableMigrationBuilder<TColumnBuilders & Record<TColumnName, TBuilderToAdd>>;

type DropColumnBuildersFromMigrationBuilder<
	TColumnBuilders extends TableColumnBuilderRecord,
	TColumns extends ColumnReadonlyArray,
> = TableMigrationBuilder<Omit<TColumnBuilders, TColumns[number]["name"]>>;

export interface TableMigrationColumnsAddedOrDropped {
	/** Columns to add */
	add: ReadonlyArray<MigrationAddColumn>;

	/** Columns to drop */
	drop: ReadonlyArray<MigrationDropColumn>;
}

interface TableMigrationAddColumnBuilderState<
	TBuilders extends TableColumnBuilderRecord,
> {
	builder: BaseColumnBuilder;
	deps: ConvertColumnRecordToReadonlyArray<
		MapBuilderRecordToColumns<TBuilders>
	>;
	name: string;

	/** Whether a builder method has been called already */
	used: {
		add: boolean;
		from: boolean;
		map: boolean;
	};
}

/** For proper type safety when adding columns since typescript sucks at object prop sibling inference. */
class TableMigrationAddColumnBuilder<
	const TPreviousBuilders extends TableColumnBuilderRecord,
	const TState extends
		TableMigrationAddColumnBuilderState<TPreviousBuilders> = {
		builder: BaseColumnBuilder;
		deps: ConvertColumnRecordToReadonlyArray<
			MapBuilderRecordToColumns<TPreviousBuilders>
		>;
		name: string;

		used: {
			add: false;
			from: false;
			map: false;
		};
	},
> {
	#name: string | undefined;
	#builder: BaseColumnBuilder | undefined;
	#deps: ColumnReadonlyArray | undefined;
	#cb: ((...deps: any[]) => never) | undefined;

	/** Set the column name and builder */
	column<
		const TColumnName extends string,
		const TColumnBuilder extends BaseColumnBuilder,
	>(
		// This should be the first method to be called
		this: true extends AndAll<
			[
				Not<TState["used"]["add"]>,
				Not<TState["used"]["from"]>,
				Not<TState["used"]["map"]>,
				TColumnName extends keyof TPreviousBuilders ? false : true,
			]
		>
			? this
			: never,
		name: TColumnName,
		builder: TColumnBuilder,
	): TableMigrationAddColumnBuilder<
		TPreviousBuilders,
		{
			name: TColumnName;
			builder: TColumnBuilder;
			deps: TState["deps"];
			used: { add: true; from: false; map: false };
		}
	> {
		this.#name = name;
		this.#builder = builder;

		return this as never;
	}

	/** Declare it's dependencies if need be */
	from<
		const TDependencies extends ConvertColumnRecordToReadonlyArray<
			MapBuilderRecordToColumns<TPreviousBuilders>
		>,
	>(
		// `from` should only be available when the column's name and builder haven been added, the method itself nor `map` have been called before, and the column can accept inserts.
		this: true extends AndAll<
			[
				Not<TState["used"]["from"]>,
				Not<TState["used"]["map"]>,
				TState["used"]["add"],
				TState["builder"] extends ColumnBuilderWithNoInsert ? false : true,
			]
		>
			? this
			: never,
		...deps: TDependencies
	): TableMigrationAddColumnBuilder<
		TPreviousBuilders,
		{
			builder: TState["builder"];
			deps: TDependencies;
			name: TState["name"];
			used: { add: true; from: true; map: false };
		}
	> {
		this.#deps = deps;

		return this as never;
	}

	/** Add the callback that will be ran to produce the required value */
	map(
		// `map` should only be available when the column's name and builder have been added and the method itself hasn't been called before, and the column can accept inserts
		this: true extends AndAll<
			[
				TState["used"]["add"],
				Not<TState["used"]["map"]>,
				TState["builder"] extends ColumnBuilderWithNoInsert ? false : true,
			]
		>
			? this
			: never,
		cb: (
			...deps: MapDependenciesToSelectValues<TState["deps"]>
		) => MigrationInsertValue<TState["name"], TState["builder"]>,
	): TableMigrationAddColumnBuilder<
		TPreviousBuilders,
		{
			builder: TState["builder"];
			deps: TState["deps"];
			name: TState["name"];
			used: { add: true; from: TState["used"]["from"]; map: true };
		}
	> {
		this.#cb = cb as never;

		return this as never;
	}

	/** Get the actual migration object based off the builder */
	build(
		this: true extends AndAll<
			[
				TState["builder"] extends ColumnBuilderWithOptionalInsert
					? true
					: false,
				TState["used"] extends { add: true; from: boolean; map: boolean }
					? true
					: false,
			]
		>
			? this
			: true extends AndAll<
						[
							TState["builder"] extends ColumnBuilderWithNoInsert
								? true
								: false,
							TState["used"] extends { add: true; from: false; map: false }
								? true
								: false,
						]
					>
				? this
				: true extends AndAll<
							[
								TState["builder"] extends ColumnBuilderWithRequiredInsert
									? true
									: false,
								TState["used"] extends { add: true; from: true; map: true }
									? true
									: false,
							]
						>
					? this
					: never,
	): MigrationAddColumnReturnObject<TState["name"], TState["builder"]> {
		if (!isNotUndefined(this.#builder) || !isNotUndefined(this.#name))
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.MigrationError,
				details: {},
				message:
					"Missing name or builder when trying to add a column. Try calling `.add(name, builder)` first.",
			});

		return {
			column: this.#builder,
			from: this.#cb ? { deps: this.#deps, map: this.#cb } : undefined,
			name: this.#name,
		};
	}
}

export const TableMigrationBuilderBuildKey = Symbol();

/** To make migrations more ergonomic. */
export class TableMigrationBuilder<
	const TColumnBuilders extends
		TableColumnBuilderRecord = TableColumnBuilderRecord,
> {
	/** Columns to add */
	#add: MigrationAddColumn[] = [];

	/** Columns to drop */
	#drop: MigrationDropColumn[] = [];

	/** Add a new column.
	 *
	 * NOTE: Don't try to overwrite a column directly. Instead, drop it first and re-add it, or if you need it's data, create a new dummy column based off the old one, drop the old one, and re-add it with using the dummy one's data.
	 */
	add<
		const TColumnName extends string,
		const TBuilderToAdd extends BaseColumnBuilder,
	>(
		cb: (
			cols: MapBuilderRecordToColumns<TColumnBuilders>,
			columnAdderBuilder: TableMigrationAddColumnBuilder<TColumnBuilders>,
		) => MigrationAddColumnReturnObject<TColumnName, TBuilderToAdd>,
	): AddColumnBuildersToMigrationBuilder<
		TColumnBuilders,
		TColumnName,
		TBuilderToAdd
	> {
		// Inject a flimsy helper for the sake of type safety :p
		const _cb = (cols: MapBuilderRecordToColumns<TColumnBuilders>) =>
			cb(cols, new TableMigrationAddColumnBuilder<TColumnBuilders>());

		this.#add.push(_cb as never);

		return this as never;
	}

	/**
	 *
	 * NOTE: It's advisable to chain this AFTER you're done adding the columns you want.
	 */
	drop<
		const TColumnsToDrop extends ConvertColumnRecordToReadonlyArray<
			MapBuilderRecordToColumns<TColumnBuilders>
		>,
	>(
		cb: (
			sourceColumns: MapBuilderRecordToColumns<TColumnBuilders>,
		) => TColumnsToDrop,
	): DropColumnBuildersFromMigrationBuilder<TColumnBuilders, TColumnsToDrop> {
		this.#drop.push(cb as never);

		return this as never;
	}

	[TableMigrationBuilderBuildKey](): TableMigrationColumnsAddedOrDropped {
		return { add: this.#add, drop: this.#drop };
	}
}
