import { custom, number, string } from "./../column";
import { ColumnMetatableName, TableMetatableName } from "../shared/constants";
import { createTable } from "./table";

export const TableMetatable = createTable(
	TableMetatableName,
	{
		/** Table name */
		name: string(),
		/** Table version */
		version: number(),
	},
	({ name }, { pk }) => [pk().on(name)],
);

export const ColumnMetatable = createTable(
	ColumnMetatableName,
	{
		columnName: string(),
		/** Set of index names that include the column */
		indexes: custom<Set<string>, Set<string>>({
			decode: (val) => val,
			encode: (val) => val,
		}),
		tableName: string(),
	},
	({ columnName, tableName }, { pk }) => [pk().on(tableName, columnName)],
);
