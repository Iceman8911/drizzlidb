import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import type { Table } from "../table";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import { UpdateQueryBuilder } from "./update";

/** Initial query builder created with a single table from the db i.e `db.from(Table)`  */
export class QueryBuilderContext<const TBaseTable extends Table> {
	constructor(
		private readonly table_: Table,
		private readonly adapter_: StorageAdapter,
		/** If unavailable, a transaction will be created on-demand via the adapter. Otherwise, it is used.
		 *
		 * NOTE: I intend to support joins, so storing the transaction rather than the exact table seems more reasonable
		 */
		private readonly transaction_?: StorageTransaction,
	) {}

	delete(): DeleteQueryBuilder<TBaseTable> {
		return new DeleteQueryBuilder(
			this.table_,
			this.adapter_,
			this.transaction_,
		);
	}

	insert(): InsertQueryBuilder<TBaseTable> {
		return new InsertQueryBuilder(
			this.table_,
			this.adapter_,
			this.transaction_,
		);
	}

	select(): SelectQueryBuilder<{
		[K in TBaseTable["name"]]: TBaseTable;
	}> {
		return new SelectQueryBuilder(
			this.table_,
			this.adapter_,
			this.transaction_,
		);
	}

	update(): UpdateQueryBuilder<TBaseTable> {
		return new UpdateQueryBuilder(
			this.table_,
			this.adapter_,
			this.transaction_,
		);
	}
}
