import { createTable, type Table } from "../../table";

export const createTableMock = (): Table =>
	createTable("MockTable", {}) as never;
