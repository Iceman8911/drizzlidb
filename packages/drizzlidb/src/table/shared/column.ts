import type { BaseColumn, BaseColumnBuilder } from "../../column/base";
import type { ColumnBuilderHelper } from "../../column/shared/column-builder-helpers";

export type TableColumnBuilderRecord = Record<string, BaseColumnBuilder>;
export type TableColumnRecord = Record<string, BaseColumn>;

export type MapBuilderRecordToColumns<
	TBuilders extends TableColumnBuilderRecord,
> = {
	[K in keyof TBuilders & string]-?: ColumnBuilderHelper.GetBuiltColumnType<
		TBuilders[K],
		K
	>;
};
