/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { ValueOf } from "type-fest";
import { BaseColumn } from "../column/base";
import type { ColumnHelper_InferDbType } from "../column/shared/column-helpers";
import { ColumnHelper_Config } from "../column/shared/column-helpers";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { IdbTypeGetIndexablePaths } from "../shared/types/idb";
import type { TableColumnRecord } from "./shared/column";

type CompositeIdxType = "index" | "primary" | "unique" | "multi";

interface ResolvedNormalColumn<TColumn extends BaseColumn = BaseColumn> {
	column: TColumn;
	type: "col";
}

interface ResolvedObjectLikeColumnWithIndexablePath<
	TColumn extends BaseColumn = BaseColumn,
	TPath extends string = string,
> {
	column: TColumn;
	/** Key path to index for object types */
	path: TPath;
	type: "path";
}

type AnyResolvedColumn =
	| ResolvedNormalColumn
	| ResolvedObjectLikeColumnWithIndexablePath;

type AnyColumnLikeArg = AnyResolvedColumn | BaseColumn;

type ResolveAnyColumnArgs<TArg extends AnyColumnLikeArg[]> = {
	[K in keyof TArg]: TArg[K] extends BaseColumn
		? { type: "col"; column: TArg[K] }
		: TArg[K] extends AnyResolvedColumn
			? TArg[K]
			: never;
};

export type TableCompositeIdxObject<
	TResolvedColumns extends AnyResolvedColumn[] = AnyResolvedColumn[],
> = {
	type: CompositeIdxType;
	columns: TResolvedColumns;
	name: string;
};

type AtLeastTwo<T = AnyColumnLikeArg> = [T, T, ...T[]];

type ExtractColumnFromAnyColumnArg<T> = T extends AnyColumnLikeArg
	? T extends BaseColumn
		? T
		: T extends AnyResolvedColumn
			? T["column"]
			: never
	: never;

type ExtractColumnState<T extends AnyColumnLikeArg> =
	ExtractColumnFromAnyColumnArg<T> extends BaseColumn<
		infer _RName,
		infer RState
	>
		? RState
		: never;

type DoColumnsAlreadyHavePrimaryKey<TColumns extends TableColumnRecord> =
	true extends {
		[K in keyof TColumns]: ExtractColumnState<
			TColumns[K]
		>["indexMeta"]["isPrimaryKey"];
	}[keyof TColumns]
		? true
		: false;

type IsColumnNullable<TColumn extends AnyColumnLikeArg> =
	ExtractColumnState<TColumn>["selectSurface"]["nullable"];

type AnyColumnNullable<TColumns extends AnyColumnLikeArg[]> =
	TColumns extends readonly [
		infer Head extends AnyColumnLikeArg,
		...infer Tail extends AnyColumnLikeArg[],
	]
		? IsColumnNullable<Head> extends true
			? true
			: AnyColumnNullable<Tail>
		: false;

interface ErrorMessage {
	primaryAndNullableIncompatibility: "🚨 Composite primary key Idx constraints cannot be enforced on nullable columns for simplicity. Choose between primary keys or nullability.";
	primaryKeyAlreadyExists: "🚨 A primary key constraint has already been set on the columns.";
	uniqueAndNullableIncompatibility: "🚨 Composite unique Idx constraints cannot be enforced on nullable columns for simplicity. Choose between uniqueness or nullability.";
}

type CompositeIdxCreateMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs]
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;
};

type CompositeIdxMultiEntryMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs]
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;
};

type ResolveUniqueIdxErrorAndValue<
	TColumnArgs extends AtLeastTwo<AnyColumnLikeArg>,
	TMode extends "result" | "arg",
> =
	true extends AnyColumnNullable<TColumnArgs>
		? { ERROR: ErrorMessage["uniqueAndNullableIncompatibility"] }
		: "arg" extends TMode
			? {}
			: TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

type CompositeIdxUniqueMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs & ResolveUniqueIdxErrorAndValue<TColumnArgs, "arg">
	): ResolveUniqueIdxErrorAndValue<TColumnArgs, "result">;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs] &
			ResolveUniqueIdxErrorAndValue<TColumnArgs, "arg">
	): ResolveUniqueIdxErrorAndValue<TColumnArgs, "result">;
};

type ResolvePrimaryIdxErrorAndValue<
	TColumnArgs extends AtLeastTwo<AnyColumnLikeArg>,
	TColumnRecord extends TableColumnRecord,
	TMode extends "result" | "arg",
> =
	true extends AnyColumnNullable<TColumnArgs>
		? { ERROR: ErrorMessage["primaryAndNullableIncompatibility"] }
		: true extends DoColumnsAlreadyHavePrimaryKey<TColumnRecord>
			? { ERROR: ErrorMessage["primaryKeyAlreadyExists"] }
			: "arg" extends TMode
				? {}
				: TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

type CompositeIdxPrimaryMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs &
			ResolvePrimaryIdxErrorAndValue<TColumnArgs, TColumnRecord, "arg">
	): ResolvePrimaryIdxErrorAndValue<TColumnArgs, TColumnRecord, "result">;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs] &
			ResolvePrimaryIdxErrorAndValue<TColumnArgs, TColumnRecord, "arg">
	): ResolvePrimaryIdxErrorAndValue<TColumnArgs, TColumnRecord, "result">;
};

type CreateResolvedObjectLikeColumn<TAllowed extends BaseColumn = BaseColumn> =
	<
		TColumn extends TAllowed,
		TPath extends IdbTypeGetIndexablePaths<ColumnHelper_InferDbType<TColumn>>,
	>(
		column: TColumn,
		path: TPath,
	) => ResolvedObjectLikeColumnWithIndexablePath<TColumn, TPath>;

type GetColumnsInRecord<TColumnRecord extends TableColumnRecord> =
	ValueOf<TColumnRecord>;

type GetPossibleArgVariantsForBaseColumn<
	TColumnRecord extends TableColumnRecord,
> =
	| GetColumnsInRecord<TColumnRecord>
	| ResolvedNormalColumn<GetColumnsInRecord<TColumnRecord>>
	| ResolvedObjectLikeColumnWithIndexablePath<
			GetColumnsInRecord<TColumnRecord>
	  >;

interface CompositeIdxMethodRecord<TColumnRecord extends TableColumnRecord> {
	/** Creates a regular composite / compound Idx between 2 or more columns. */
	index: CompositeIdxCreateMethod<
		GetPossibleArgVariantsForBaseColumn<TColumnRecord>
	>;

	/** Only useful when you have a column storing non-nested array values with directly indexable elements like numbers, strings, dates, buffers, etc and you wish to individually index each element.
	 *
	 * This is intentionally incompatible with `.unique()` since mixing either is normally a mistake and blows up complexity.
	 */
	multiEntry: CompositeIdxMultiEntryMethod<
		GetPossibleArgVariantsForBaseColumn<TColumnRecord>
	>;

	/** Useful for columns with object-like values but have indexable properties / sub-properties like Blobs and custom json.
	 *
	 * Use it like `index("idx_name", path(columnThatStoresJson, "path.to.indexable.prop"))`
	 */
	path: CreateResolvedObjectLikeColumn<GetColumnsInRecord<TColumnRecord>>;

	/** Creates a unique primary key-based composite / compound Idx between 2 or more columns.
	 *
	 * Won't work if a primary key already exists.
	 *
	 * NOTE: The uniqueness is calculated based off the individual columns, not the Idx tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
	 */
	primary: CompositeIdxPrimaryMethod<
		GetPossibleArgVariantsForBaseColumn<TColumnRecord>,
		TColumnRecord
	>;

	/** Creates a unique composite / compound Idx between 2 or more columns.
	 *
	 * NOTE: The uniqueness is calculated based off the individual columns, not the Idx tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
	 */
	unique: CompositeIdxUniqueMethod<
		GetPossibleArgVariantsForBaseColumn<TColumnRecord>
	>;
}

export type TableCompositeIdxCallback<
	TColumns extends TableColumnRecord = TableColumnRecord,
> = (
	columns: TColumns,
	compositeIdxMethod: CompositeIdxMethodRecord<TColumns>,
) => ReadonlyArray<TableCompositeIdxObject>;

const isString = (val: unknown): val is string => typeof val === "string";
const isBaseColumn = (val: unknown): val is BaseColumn =>
	val instanceof BaseColumn;

const getColumnFromColumnLikeArg = (arg: AnyColumnLikeArg): BaseColumn =>
	isBaseColumn(arg) ? arg : arg.column;

const getCompositeIdx = ({
	args,
	cb,
	type,
	suffix,
}: {
	args: [string, ...AtLeastTwo] | AtLeastTwo;
	type: CompositeIdxType;
	cb?(column: BaseColumn): void;
	suffix: string;
}) => {
	const res: TableCompositeIdxObject = { columns: [], name: "", type };

	let shouldMakeCustomName = false;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];

		if (!i) {
			// First element is a custom index name
			if (isString(arg)) res.name = arg;
			else shouldMakeCustomName = true;
		}

		if (!isString(arg)) {
			const _arg = arg as AnyColumnLikeArg;

			cb?.(getColumnFromColumnLikeArg(_arg));

			const resolvedColumn: AnyResolvedColumn = isBaseColumn(_arg)
				? { column: _arg, type: "col" }
				: _arg;

			res.columns.push(resolvedColumn);

			if (shouldMakeCustomName) res.name += `${resolvedColumn.column.name}_`;
		}
	}

	if (shouldMakeCustomName) res.name += `${suffix}_idx`;

	return res as never;
};

export const makeTableCompositeIdxMethods = <
	TColumnRecord extends TableColumnRecord,
>(
	tableName: string,
): CompositeIdxMethodRecord<TColumnRecord> => ({
	index: (...args) =>
		getCompositeIdx({ args: args as never, suffix: "", type: "index" }),

	multiEntry: (...args) =>
		getCompositeIdx({ args: args as never, suffix: "multi", type: "multi" }),

	path: (column, path) => ({
		column,
		path,
		type: "path",
	}),

	primary: (...args) =>
		getCompositeIdx({
			args: args as never,
			cb(col) {
				const { name } = col;
				const { isPrimaryKey, isNullable } = col[ColumnHelper_Config];

				if (isPrimaryKey)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.DuplicatePrimaryKey,
						details: { column: name, existingColumn: name, table: tableName },
						message:
							"Pre-existing primary key conflicts with composite key creation.",
					});

				if (isNullable)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintNullabilityViolation,
						details: {
							columns: [name],
							constraintType: "primary",
							nullableColumn: name,
							table: tableName,
						},
						message: "Composite primary key-pairs cannot be nullable.",
					});
			},
			suffix: "primary",
			type: "primary",
		}),

	unique: (...args) =>
		getCompositeIdx({
			args: args as never,
			cb(col) {
				if (col[ColumnHelper_Config].isNullable)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintNullabilityViolation,
						details: {
							columns: [col.name],
							constraintType: "unique",
							nullableColumn: col.name,
							table: tableName,
						},
						message: "Composite unique key-pairs cannot be nullable.",
					});
			},
			suffix: "unique",
			type: "unique",
		}),
});
