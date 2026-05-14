import type { BaseColumn, BaseColumnBuilder } from "../../column/base";

export type TableColumnBuilderRecord = Record<string, BaseColumnBuilder>;
export type TableColumnRecord = Record<string, BaseColumn>;

type ConvertBuilderToColumn<
	TBuilder extends BaseColumnBuilder,
	TKeyName extends string,
> =
	TBuilder extends BaseColumnBuilder<infer RName, infer RState>
		? BaseColumn<string extends RName ? TKeyName : RName, RState>
		: never;

export type MapBuilderRecordToColumns<
	TBuilders extends TableColumnBuilderRecord,
> = {
	[K in keyof TBuilders & string]: ConvertBuilderToColumn<TBuilders[K], K>;
};
