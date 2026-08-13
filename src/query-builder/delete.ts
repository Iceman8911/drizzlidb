import type {
	InferTableColumnRecordType,
	ReadonlyTableRecord,
} from "@/table/shared/types/column";
import { clone } from "../shared/util";
import { QueryBuilder } from "./base";
import { ReturningQueryBuilder } from "./returning-query-builder";
import type { QueryBuilderDataReturnShape } from "./shared/types";

export class DeleteQueryBuilder<
	const TTableRecord extends ReadonlyTableRecord,
> extends ReturningQueryBuilder<TTableRecord> {
	/** Deletes the rows using the given query and returns the number of rows deleted */
	override async run(): Promise<number> {
		return 0;
	}

	override clone(): DeleteQueryBuilder<TTableRecord> {
		const instance = new DeleteQueryBuilder<TTableRecord>(
			this.tableRecord_,
			this.adapter_,
			this.transaction_,
		);

		instance.state_ = this.state_;

		return instance;
	}
}
