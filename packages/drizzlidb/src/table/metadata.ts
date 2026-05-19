import { number, string } from "../column";
import { LIBRARY_NAME } from "../shared/constants";
import { createTable } from "./table";

export const TableMetatable = createTable(
	`__${LIBRARY_NAME}_table_meta`,
	{
		name: string(),
		/** Table version */
		version: number(),
	},
	undefined,
	true,
);
