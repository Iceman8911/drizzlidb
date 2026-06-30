import { createTable, type Table } from "../../table/table";

export const createTableMock = (): Table =>
	createTable("MockTable", {}) as never;
