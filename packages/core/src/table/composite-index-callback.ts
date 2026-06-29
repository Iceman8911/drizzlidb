/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */

import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ValueOf } from "type-fest";
import { Column } from "../column/base";
import type { InferColumnDbType } from "../column/custom";
import {
	ColumnIndexTypeEnum,
	type CompositeColumnIndexTypeEnum,
} from "../column/shared/enum";
import type { TableColumnRecord } from "./shared/column";

interface ResolvedNormalColumn<TColumn extends Column = Column> {
	column: TColumn;
	type: "col";
}

interface ResolvedObjectLikeColumnWithIndexablePath<
	TColumn extends Column = Column,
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

type AnyColumnLikeArg = AnyResolvedColumn | Column;

type ResolveAnyColumnArgs<TArg extends AnyColumnLikeArg[]> = {
	[K in keyof TArg]: TArg[K] extends Column
		? { type: "col"; column: TArg[K] }
		: TArg[K] extends AnyResolvedColumn
			? TArg[K]
			: never;
};

export type TableCompositeIdxObject<
	TResolvedColumns extends AnyResolvedColumn[] = AnyResolvedColumn[],
> = {
	type: CompositeColumnIndexTypeEnum;
	columns: TResolvedColumns;
	name: string;
};

type AtLeastTwo<T = AnyColumnLikeArg> = [T, T, ...T[]];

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

type CompositeIdxUniqueMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs]
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;
};

type CompositeIdxPrimaryMethod<
	TAllowed extends AnyColumnLikeArg = AnyColumnLikeArg,
> = {
	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: TColumnArgs
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;

	<TColumnArgs extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumnArgs]
	): TableCompositeIdxObject<ResolveAnyColumnArgs<TColumnArgs>>;
};

type CreateResolvedObjectLikeColumn<TAllowed extends Column = Column> = <
	TColumn extends TAllowed,
	TPath extends GetIndexablePathsFromObject<InferColumnDbType<TColumn>>,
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
		GetPossibleArgVariantsForBaseColumn<TColumnRecord>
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
const isBaseColumn = (val: unknown): val is Column => val instanceof Column;

const getColumnFromColumnLikeArg = (arg: AnyColumnLikeArg): Column =>
	isBaseColumn(arg) ? arg : arg.column;

const getCompositeIdx = ({
	args,
	cb,
	type,
	suffix,
}: {
	args: [string, ...AtLeastTwo] | AtLeastTwo;
	type: CompositeColumnIndexTypeEnum;
	cb?(column: Column): void;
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
		getCompositeIdx({
			args: args as never,
			suffix: "index",
			type: ColumnIndexTypeEnum.CompositeIndex,
		}),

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
				const { isNullable } = col["~cfg"];

				if (col["~hasIdxType"](ColumnIndexTypeEnum.Primary))
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintViolation,
						details: {
							columns: [name],
							kind: "primary-key",
							table: tableName,
						},
						message:
							"Pre-existing primary key conflicts with composite key creation.",
					});

				if (isNullable)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintViolation,
						details: {
							columns: [name],
							kind: "nullability",
							table: tableName,
						},
						message: "Composite primary key-pairs cannot be nullable.",
					});
			},
			suffix: "primary",
			type: ColumnIndexTypeEnum.CompositePrimary,
		}),

	unique: (...args) =>
		getCompositeIdx({
			args: args as never,
			cb(col) {
				if (col["~cfg"].isNullable)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintViolation,
						details: {
							columns: [col.name],
							kind: "nullability",
							table: tableName,
						},
						message: "Composite unique key-pairs cannot be nullable.",
					});
			},
			suffix: "unique",
			type: ColumnIndexTypeEnum.CompositeUnique,
		}),
});
