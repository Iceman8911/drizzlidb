import { custom, number, string } from "../column";
import { LIBRARY_NAME } from "../shared/constants";
import { createTable } from "./table";

export const TableMetatable = createTable(
	`__${LIBRARY_NAME}_table_meta`,
	{
		/** Table name */
		name: string(),
		/** Table version */
		version: number(),
	},
	undefined,
	true,
);

export const ColumnMetatable = createTable(
	`__${LIBRARY_NAME}_column_meta`,
	{
		columnName: string(),
		/** Set of index names that include the column */
		indexes: custom<Set<string>, Set<string>>().codec({
			fromDb: (val) => val,
			toDb: (val) => val,
		}),
		tableName: string(),
	},
	(columns, { index }) => [index(columns.tableName, columns.columnName)],
	true,
);
