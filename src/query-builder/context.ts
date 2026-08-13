import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import type { AtLeastOne } from "@/shared/types/util";
import type { ReadonlyTableRecord } from "@/table/shared/types/column";
import type { Table } from "../table";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import { UpdateQueryBuilder } from "./update";

/** Initial query builder created with a single table from the db i.e `db.from(Table)`  */
export class QueryBuilderContext<
	const TBaseTable extends Table,
	// Cached helpers
	const TMappedTableRecord extends ReadonlyTableRecord = {
		[K in TBaseTable["name"]]: TBaseTable;
	},
> {
	private readonly tableRecord_: ReadonlyTableRecord;

	constructor(
		table: Table,
		private readonly adapter_: StorageAdapter,
		/** If unavailable, a transaction will be created on-demand via the adapter. Otherwise, it is used.
		 *
		 * NOTE: I intend to support joins, so storing the transaction rather than the exact table seems more reasonable
		 */
		private readonly transaction_?: StorageTransaction,
	) {
		this.tableRecord_ = { [table.name]: table };
	}

	delete(): DeleteQueryBuilder<TMappedTableRecord> {
		return new DeleteQueryBuilder(
			this.tableRecord_,
			this.adapter_,
			this.transaction_,
		);
	}

	insert(): InsertQueryBuilder<TMappedTableRecord> {
		return new InsertQueryBuilder(
			this.tableRecord_,
			this.adapter_,
			this.transaction_,
		);
	}

	select(): SelectQueryBuilder<TMappedTableRecord> {
		return new SelectQueryBuilder(
			this.tableRecord_,
			this.adapter_,
			this.transaction_,
		);
	}

	update(): UpdateQueryBuilder<TMappedTableRecord> {
		return new UpdateQueryBuilder(
			this.tableRecord_,
			this.adapter_,
			this.transaction_,
		);
	}
}
