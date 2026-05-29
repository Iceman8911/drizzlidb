import { custom, number, string } from "repo/column/index";
import { ColumnMetatableName, TableMetatableName } from "repo/shared/constants";
import { createTable } from "repo/table/table";

export const TableMetatable = createTable(TableMetatableName, {
	/** Table name */
	name: string().primary(),
	/** Table version */
	version: number(),
});
export type TableMetatable = typeof TableMetatable.$infer;

export const ColumnMetatable = createTable(
	ColumnMetatableName,
	{
		columnName: string(),
		/** Set of index names that include the column */
		indexes: custom<Set<string>, Set<string>>().codec({
			fromDb: (val) => val,
			toDb: (val) => val,
		}),
		tableName: string(),
	},
	(columns, { primary }) => [primary(columns.tableName, columns.columnName)],
);
export type ColumnMetatable = typeof ColumnMetatable.$infer;
