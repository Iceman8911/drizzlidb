import type { StorageAdapter } from "@repo/adapter/base";
import type { Table } from "../table";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import { UpdateQueryBuilder } from "./update";

/** Initial query builder created with a single table from the db i.e `db.from(Table)`  */
export class QueryBuilderContext<const TTable extends Table> {
	readonly #adapter: StorageAdapter;
	readonly #table: TTable;

	constructor(table: TTable, adapter: StorageAdapter) {
		this.#adapter = adapter;
		this.#table = table;
	}

	delete(): DeleteQueryBuilder<TTable> {
		return new DeleteQueryBuilder(this.#table, this.#adapter);
	}

	insert(): InsertQueryBuilder<TTable> {
		return new InsertQueryBuilder(this.#table, this.#adapter);
	}

	select(): SelectQueryBuilder<TTable> {
		return new SelectQueryBuilder(this.#table, this.#adapter);
	}

	update(): UpdateQueryBuilder<TTable> {
		return new UpdateQueryBuilder(this.#table, this.#adapter);
	}
}
