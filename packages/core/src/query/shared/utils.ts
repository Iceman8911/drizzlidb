import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { Column } from "../../column/base";
import type { InferColumnSelectType } from "../../column/shared/types/column-helpers";

/** Infers the indexable paths for a column's select value type */
type ColumnIndexablePaths<TColumn extends Column> = GetIndexablePathsFromObject<
	InferColumnSelectType<TColumn>
>;

export interface QueryArgColumnWithPath<
	TColumn extends Column = Column,
	TPath extends ColumnIndexablePaths<TColumn> = never,
> {
	column: TColumn;

	/** When the column stores object-like data. This should point to a the property within for either sorting or indexing purposes */
	path: TPath;
}

export type AnyQueryArgColumn<
	TColumn extends Column = Column,
	TPath extends ColumnIndexablePaths<TColumn> = ColumnIndexablePaths<TColumn>,
> = TColumn | QueryArgColumnWithPath<TColumn, TPath>;

export type InferColumnFromAnyQueryArgColumn<T extends AnyQueryArgColumn> =
	T extends Column ? T : T extends QueryArgColumnWithPath ? T["column"] : never;

export type InferPathFromAnyQueryArgColumn<T extends AnyQueryArgColumn> =
	T extends Column
		? never
		: T extends QueryArgColumnWithPath
			? T["path"]
			: never;

/** For columns storing object values with nested props that are indexable / comparable */
export const path = <
	TColumn extends Column,
	TPath extends ColumnIndexablePaths<TColumn>,
>(
	column: TColumn,
	path: TPath,
): QueryArgColumnWithPath<TColumn, TPath> => ({ column, path });

export const getColumnFromAnyQueryArgColumn = <TColumn extends Column>(
	arg: AnyQueryArgColumn<TColumn>,
): TColumn => (arg instanceof Column ? arg : arg.column);

export const getPathFromAnyQueryArgColumn = (
	arg: AnyQueryArgColumn,
): string | undefined => (arg instanceof Column ? undefined : arg.path);
