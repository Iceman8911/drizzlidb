import type { Table } from "repo/table/index";

/** Intermediate query builder created with a single table from the db  */
export class BaseQueryBuilder<TTable extends Table> {
	readonly #table: TTable;

	constructor(table: TTable) {
		this.#table = table;
	}
}
