import type { BaseColumn, BaseColumnBuilder } from "../../column/base";
import type { ColumnBuilderHelper } from "../../column/shared/column-builder-helpers";

export type TableColumnBuilderRecord = Record<string, BaseColumnBuilder>;
export type ReadonlyTableColumnBuilderRecord =
	Readonly<TableColumnBuilderRecord>;

export type TableColumnRecord = Record<string, BaseColumn>;
export type ReadonlyTableColumnRecord = Readonly<TableColumnRecord>;

export type MapBuilderRecordToColumns<
	TBuilders extends TableColumnBuilderRecord,
> = {
	[K in keyof TBuilders & string]-?: ColumnBuilderHelper.GetBuiltColumnType<
		TBuilders[K],
		K
	>;
};
