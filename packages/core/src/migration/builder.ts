/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { RESERVED_ROW_METADATA_IDENTIFIER } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ValueOf } from "type-fest";
import type { Column, ColumnBuilder } from "../column/base";
import type {
	InferBuiltColumnType,
	InferCombinedSelectTypeFromColumns,
} from "../column/shared/types/column-helpers";
import { createReservedIdentifierError } from "../shared/error";
import { isNotUndefined } from "../shared/util";
import type { TableCompositeIdxCallback } from "../table/composite-index-callback";
import type {
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "../table/shared/column";

type ColumnReadonlyArray = ReadonlyArray<Column>;

type ConvertColumnRecordToReadonlyArray<TColumns extends TableColumnRecord> =
	ReadonlyArray<ValueOf<TColumns>>;

type MigrationInsertValue<
	TBuilderName extends string,
	TBuilder extends ColumnBuilder,
> = ValueOf<InferBuiltColumnType<TBuilder, TBuilderName>["$infer"]["insert"]>;

/** Due to typescript limitations a helper must be used to preserve inference between sibling props */
type MigrationFromObject<
	TBuilderName extends string = string,
	TBuilder extends ColumnBuilder = ColumnBuilder,
	TSourceColumns extends TableColumnRecord = TableColumnRecord,
	TDeps extends
		ConvertColumnRecordToReadonlyArray<TSourceColumns> = ConvertColumnRecordToReadonlyArray<TSourceColumns>,
> = {
	/** Column dependencies whose underlying values are needed to intialize the added column. */
	deps?: TDeps;

	/** Mapper method that produces the actual initial column value based off the given dependencies (if available).
	 */
	map: (
		...values: InferCombinedSelectTypeFromColumns<TDeps>
	) => MigrationInsertValue<TBuilderName, TBuilder>;
};

interface MigrationAddColumnReturnObject<
	TColumnName extends string = string,
	TBuilder extends ColumnBuilder = ColumnBuilder,
> {
	builder: TBuilder;
	from?: MigrationFromObject;
	name: TColumnName;
}

export type MigrationAddColumnOperation = (
	sourceColums: TableColumnRecord,
) => MigrationAddColumnReturnObject;

export type MigrationDropColumnOperation = (
	sourceColumns: TableColumnRecord,
) => ReadonlyArray<Column>;

type MigrationAddColumnBuilderInitialState<
	TBuilders extends TableColumnBuilderRecord,
> = {
	builder: ColumnBuilder;
	deps: ConvertColumnRecordToReadonlyArray<
		MapBuilderRecordToColumns<TBuilders>
	>;
	name: string;

	/** Whether a builder method has been called already */
	used: {
		add: false;
		from: false;
		map: false;
	};
};
/** For columns where inserts are removed (generated, computed, etc.) */
type IsColumnBuilderNoInsert<TBuilder extends ColumnBuilder> =
	TBuilder["~state"]["insertMode"] extends "absent" ? true : false;

/** For columns that have a default insert value of some kind. */
type IsColumnBuilderOptionalInsert<TBuilder extends ColumnBuilder> =
	TBuilder["~state"]["insertMode"] extends "optional" ? true : false;

/** For columns that require a value on insert. */
type IsColumnBuilderRequiredInsert<TBuilder extends ColumnBuilder> =
	TBuilder["~state"]["insertMode"] extends "required" ? true : false;

type AddColumnBuildersToMigrationBuilder<
	TColumnBuilders extends TableColumnBuilderRecord,
	TColumnName extends string,
	TBuilderToAdd extends ColumnBuilder,
> = MigrationBuilder<TColumnBuilders & Record<TColumnName, TBuilderToAdd>>;

type DropColumnBuildersFromMigrationBuilder<
	TColumnBuilders extends TableColumnBuilderRecord,
	TColumns extends ColumnReadonlyArray,
> = MigrationBuilder<Omit<TColumnBuilders, TColumns[number]["name"]>>;

export type MigrationAnyColumnOperation =
	| {
			type: "add";
			/** Column to add */
			op: MigrationAddColumnOperation;
	  }
	| {
			type: "drop";
			/** Columns to drop */
			op: MigrationDropColumnOperation;
	  }
	| {
			type: "index";
			/** Composite indexes to create */
			op: TableCompositeIdxCallback;
	  };

export type MigrationAnyColumnOperations = MigrationAnyColumnOperation[];

interface MigrationAddColumnBuilderState<
	TBuilders extends TableColumnBuilderRecord,
> {
	builder: ColumnBuilder;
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

type MigrationAddColumnBuilderCanAdd<
	TPreviousBuilders extends TableColumnBuilderRecord,
	TState extends MigrationAddColumnBuilderState<TPreviousBuilders>,
	TColumnName extends string,
> = TState["used"]["add"] extends true
	? false
	: TState["used"]["from"] extends true
		? false
		: TState["used"]["map"] extends true
			? false
			: TColumnName extends keyof TPreviousBuilders
				? false
				: true;

type MigrationAddColumnBuilderCanFrom<
	TPreviousBuilders extends TableColumnBuilderRecord,
	TState extends MigrationAddColumnBuilderState<TPreviousBuilders>,
> = TState["used"]["from"] extends true
	? false
	: TState["used"]["map"] extends true
		? false
		: TState["used"]["add"] extends true
			? true extends IsColumnBuilderNoInsert<TState["builder"]>
				? false
				: true
			: false;

type MigrationAddColumnBuilderCanMap<
	TPreviousBuilders extends TableColumnBuilderRecord,
	TState extends MigrationAddColumnBuilderState<TPreviousBuilders>,
> = TState["used"]["map"] extends true
	? false
	: TState["used"]["add"] extends true
		? true extends IsColumnBuilderNoInsert<TState["builder"]>
			? false
			: true
		: false;

type MigrationAddColumnBuilderCanBuild<
	TState extends {
		builder: ColumnBuilder;
		used: {
			add: boolean;
			from: boolean;
			map: boolean;
		};
	},
> =
	true extends IsColumnBuilderOptionalInsert<TState["builder"]>
		? TState["used"]["add"] extends true
			? true
			: false
		: true extends IsColumnBuilderNoInsert<TState["builder"]>
			? TState["used"]["add"] extends true
				? TState["used"]["from"] extends false
					? TState["used"]["map"] extends false
						? true
						: false
					: false
				: false
			: true extends IsColumnBuilderRequiredInsert<TState["builder"]>
				? TState["used"]["add"] extends true
					? TState["used"]["from"] extends true
						? TState["used"]["map"] extends true
							? true
							: false
						: false
					: false
				: false;

/** For proper type safety when adding columns since typescript sucks at object prop sibling inference. */
class MigrationAddColumnBuilder<
	const TPreviousBuilders extends TableColumnBuilderRecord,
	const TState extends
		MigrationAddColumnBuilderState<TPreviousBuilders> = MigrationAddColumnBuilderInitialState<TPreviousBuilders>,
> {
	#name: string | undefined;
	#builder: ColumnBuilder | undefined;
	#deps: ColumnReadonlyArray | undefined;
	#cb: ((...deps: any[]) => never) | undefined;

	/** Set the column name and builder */
	column<
		const TColumnName extends string,
		const TColumnBuilder extends ColumnBuilder,
	>(
		// This should be the first method to be called
		this: true extends MigrationAddColumnBuilderCanAdd<
			TPreviousBuilders,
			TState,
			TColumnName
		>
			? this
			: never,
		name: TColumnName,
		builder: TColumnBuilder,
	): MigrationAddColumnBuilder<
		TPreviousBuilders,
		{
			name: TColumnName;
			builder: TColumnBuilder;
			deps: TState["deps"];
			used: { add: true; from: false; map: false };
		}
	> {
		if (RESERVED_ROW_METADATA_IDENTIFIER === name)
			throw createReservedIdentifierError(RESERVED_ROW_METADATA_IDENTIFIER);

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
		this: true extends MigrationAddColumnBuilderCanFrom<
			TPreviousBuilders,
			TState
		>
			? this
			: never,
		...deps: TDependencies
	): MigrationAddColumnBuilder<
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
		this: true extends MigrationAddColumnBuilderCanMap<
			TPreviousBuilders,
			TState
		>
			? this
			: never,
		cb: (
			...deps: InferCombinedSelectTypeFromColumns<TState["deps"]>
		) => MigrationInsertValue<TState["name"], TState["builder"]>,
	): MigrationAddColumnBuilder<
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
		this: true extends MigrationAddColumnBuilderCanBuild<TState> ? this : never,
	): MigrationAddColumnReturnObject<TState["name"], TState["builder"]> {
		if (!isNotUndefined(this.#builder) || !isNotUndefined(this.#name))
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidSchema,
				message:
					"Missing name or builder when trying to add a column. Try calling `.add(name, builder)` first.",
			});

		return {
			builder: this.#builder,
			from: this.#cb ? { deps: this.#deps, map: this.#cb } : undefined,
			name: this.#name,
		};
	}
}

/** To make migrations more ergonomic.
 *
 * Migration operations are stored in order of insertion.
 */
export class MigrationBuilder<
	const TColumnBuilders extends
		TableColumnBuilderRecord = TableColumnBuilderRecord,
> {
	#operations: MigrationAnyColumnOperation[] = [];

	declare _type: {
		columns: MapBuilderRecordToColumns<TColumnBuilders>;
	};

	/** Add a new column.
	 *
	 * NOTE: Don't try to overwrite a column directly. Instead, drop it first and re-add it, or if you need it's data, create a new dummy column based off the old one, drop the old one, and re-add it with using the dummy one's data.
	 */
	add<
		const TColumnName extends string,
		const TBuilderToAdd extends ColumnBuilder,
	>(
		cb: (
			cols: typeof this._type.columns,
			columnAdderBuilder: MigrationAddColumnBuilder<TColumnBuilders>,
		) => MigrationAddColumnReturnObject<TColumnName, TBuilderToAdd>,
	): AddColumnBuildersToMigrationBuilder<
		TColumnBuilders,
		TColumnName,
		TBuilderToAdd
	> {
		// Inject a flimsy helper for the sake of type safety :p
		const _cb = (cols: typeof this._type.columns) =>
			cb(
				cols,
				new MigrationAddColumnBuilder<
					TColumnBuilders,
					MigrationAddColumnBuilderInitialState<TColumnBuilders>
				>(),
			);

		this.#operations.push({ op: _cb as never, type: "add" });

		return this as never;
	}

	drop<
		const TColumnsToDrop extends ConvertColumnRecordToReadonlyArray<
			typeof this._type.columns
		>,
	>(
		cb: (sourceColumns: typeof this._type.columns) => TColumnsToDrop,
	): DropColumnBuildersFromMigrationBuilder<TColumnBuilders, TColumnsToDrop> {
		this.#operations.push({ op: cb as never, type: "drop" });

		return this as never;
	}

	/** Add composite indexes */
	index(
		compositeIdxCb: TableCompositeIdxCallback<typeof this._type.columns>,
	): this {
		this.#operations.push({ op: compositeIdxCb as never, type: "index" });

		return this as never;
	}

	"~build"(): MigrationAnyColumnOperations {
		return this.#operations;
	}
}
