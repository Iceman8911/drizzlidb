import { createTable, type Table } from "repo/table/index";

export const createTableMock = (): Table =>
	createTable("MockTable", {}) as never;
