import type { BaseColumn, BaseColumnBuilder } from "repo/column/base";

export type ColumnBuilderHelper_GetBuiltColumnType<
	TBuilder extends BaseColumnBuilder,
	TColumnKey extends string,
> = BaseColumn<TColumnKey, TBuilder["~state"]>;
