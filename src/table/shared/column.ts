import type { Simplify, UnionToIntersection } from "type-fest";
import type { Column, ColumnBuilder } from "../../../../column/base";
import type { InferBuiltColumnType } from "../../../../column/shared/types/column-helpers";

export type TableColumnBuilderRecord = Record<string, ColumnBuilder>;
export type ReadonlyTableColumnBuilderRecord =
	Readonly<TableColumnBuilderRecord>;

export type TableColumnRecord = Record<string, Column>;
export type ReadonlyTableColumnRecord = Readonly<TableColumnRecord>;

export type MapBuilderRecordToColumns<
	TBuilders extends TableColumnBuilderRecord,
> = {
	[K in keyof TBuilders & string]-?: InferBuiltColumnType<TBuilders[K], K>;
};

export type InferTableColumnRecordType<
	TColumns extends TableColumnRecord,
	TMode extends "insert" | "select" | "update",
> = Simplify<
	UnionToIntersection<TColumns[keyof TColumns][`$infer${Capitalize<TMode>}`]>
>;
