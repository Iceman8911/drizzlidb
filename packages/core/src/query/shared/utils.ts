import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { BaseColumn } from "../../column/base";

export interface QueryArgColumnWithPath<
	TColumn extends BaseColumn = BaseColumn,
	TPath extends GetIndexablePathsFromObject<TColumn> = never,
> {
	column: TColumn;

	/** When the column stores object-like data. This should point to a the property within for either sorting or indexing purposes */
	path: TPath;
}

export type AnyQueryArgColumn<
	TColumn extends BaseColumn = BaseColumn,
	TPath extends GetIndexablePathsFromObject<TColumn> = never,
> = TColumn | QueryArgColumnWithPath<TColumn, TPath>;

export type InferColumnFromAnyQueryArgColumn<T extends AnyQueryArgColumn> =
	T extends BaseColumn
		? T
		: T extends QueryArgColumnWithPath
			? T["column"]
			: never;

export type InferPathFromAnyQueryArgColumn<T extends AnyQueryArgColumn> =
	T extends BaseColumn
		? T
		: T extends QueryArgColumnWithPath
			? T["column"]
			: never;

/** For columns storing object values with nested props that are indexable / comparable */
export const path = <
	TColumn extends BaseColumn,
	TPath extends GetIndexablePathsFromObject<TColumn>,
>(
	column: TColumn,
	path: TPath,
): QueryArgColumnWithPath<TColumn, TPath> => ({ column, path });

export const getColumnFromAnyQueryArgColumn = <TColumn extends BaseColumn>(
	arg: AnyQueryArgColumn<TColumn>,
): TColumn => (arg instanceof BaseColumn ? arg : arg.column);

export const getPathFromAnyQueryArgColumn = (
	arg: AnyQueryArgColumn,
): string | undefined => (arg instanceof BaseColumn ? undefined : arg.path);
