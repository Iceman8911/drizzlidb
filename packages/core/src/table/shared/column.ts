import type { BaseColumn, BaseColumnBuilder } from "../../column/base";
import type { ColumnBuilderHelper_GetBuiltColumnType } from "../../column/shared/column-builder-helpers";

export type TableColumnBuilderRecord = Record<string, BaseColumnBuilder>;
export type ReadonlyTableColumnBuilderRecord =
	Readonly<TableColumnBuilderRecord>;

export type TableColumnRecord = Record<string, BaseColumn>;
export type ReadonlyTableColumnRecord = Readonly<TableColumnRecord>;

export type MapBuilderRecordToColumns<
	TBuilders extends TableColumnBuilderRecord,
> = {
	[K in keyof TBuilders & string]-?: ColumnBuilderHelper_GetBuiltColumnType<
		TBuilders[K],
		K
	>;
};
