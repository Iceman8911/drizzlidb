import type { Table } from "../table";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import type { QueryTransactionOrAdapter } from "./shared/types";
import { UpdateQueryBuilder } from "./update";

/** Initial query builder created with a single table from the db i.e `db.from(Table)`  */
export class QueryBuilderContext<const TTable extends Table> {
	/** I intend to support joins, so storing the transaction rather than the exact table seems more reasonable */
	readonly #trxOrAdapter: QueryTransactionOrAdapter;
	readonly #table: TTable;

	constructor(table: TTable, transaction: QueryTransactionOrAdapter) {
		this.#trxOrAdapter = transaction;
		this.#table = table;
	}

	delete(): DeleteQueryBuilder<TTable> {
		return new DeleteQueryBuilder(this.#table, this.#trxOrAdapter);
	}

	insert(): InsertQueryBuilder<TTable> {
		return new InsertQueryBuilder(this.#table, this.#trxOrAdapter);
	}

	select(): SelectQueryBuilder<TTable> {
		return new SelectQueryBuilder(this.#table, this.#trxOrAdapter);
	}

	update(): UpdateQueryBuilder<TTable> {
		return new UpdateQueryBuilder(this.#table, this.#trxOrAdapter);
	}
}
