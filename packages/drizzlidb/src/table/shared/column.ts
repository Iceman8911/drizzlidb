import type { BaseColumn, BaseColumnBuilder } from "../../column/base";

export type TableColumnBuilderRecord = Record<string, BaseColumnBuilder>;
export type TableColumnRecord = Record<string, BaseColumn>;
