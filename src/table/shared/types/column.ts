import type { Simplify, UnionToIntersection, ValueOf } from "type-fest";
import type { Column, ColumnBuilder } from "@/column/base";
import type {
	InferBuiltColumnType,
	InferColumnTypeAsObject,
} from "@/column/shared/types/column-helpers";
import type { Table } from "@/table/table";

export type TableColumnBuilderRecord = Record<string, ColumnBuilder>;
export type ReadonlyTableColumnBuilderRecord =
	Readonly<TableColumnBuilderRecord>;

export type TableColumnRecord = Record<string, Column>;
export type ReadonlyTableColumnRecord = Readonly<TableColumnRecord>;

export type TableRecord = Record<string, Table>;
export type ReadonlyTableRecord = Readonly<TableRecord>;

export type MapColumnBuilderToColumns<
	TBuilders extends TableColumnBuilderRecord,
	TTableName extends string = string,
> = {
	[K in keyof TBuilders & string]-?: InferBuiltColumnType<
		TBuilders[K],
		K,
		TTableName
	>;
};

export type InferTableColumnRecordType<
	TColumns extends ReadonlyTableColumnRecord,
	TMode extends "insert" | "select" | "update",
> = Simplify<
	UnionToIntersection<
		ValueOf<{
			[K in keyof TColumns]: InferColumnTypeAsObject<TColumns[K], TMode>;
		}>
	>
>;
