import { LIBRARY_NAME } from "@/shared/constants";
import { number, string } from "./../column";
import { createTable } from "./table";

const getInternalTableName = <T extends string>(suffix: T) =>
	`__${LIBRARY_NAME}_table_${suffix}` as const;

export const TableMetatable = createTable(
	getInternalTableName("TableMetatable"),
	{
		/** Table name */
		name: string(),
		/** Table version */
		version: number(),
	},
	({ name }, { pk }) => [pk().on(name)],
);
