import type { AdapterValueGetIndexablePaths } from "@repo/adapter/shared";
import type { BaseColumn } from "../../column/base";

export interface QueryArgColumnWithPath {
	column: BaseColumn;

	/** When the column stores object-like data. This should point to a the property within for either sorting or indexing purposes */
	path: string;
}

export type AnyQueryArgColumn = BaseColumn | QueryArgColumnWithPath;

export type InferColumnFromAnyQueryArgColumn<T extends AnyQueryArgColumn> =
	T extends BaseColumn
		? T
		: T extends QueryArgColumnWithPath
			? T["column"]
			: never;

/** For columns storing object values with nested props that are indexable / comparable */
export const path = <TColumn extends BaseColumn>(
	column: TColumn,
	path: AdapterValueGetIndexablePaths<TColumn>,
): QueryArgColumnWithPath => ({ column, path });
