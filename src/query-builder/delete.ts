import type { InferTableColumnRecordType } from "@/table/shared/types/column";
import { clone } from "../shared/util";
import type { Table } from "../table";
import { SharedQueryBuilder } from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

export class DeleteQueryBuilder<
	const TTable extends Table,
> extends SharedQueryBuilder<TTable> {
	override async returning<
		const TReturnValueShape extends QueryBuilderSelectReturnShape<
			TTable["columns"]
		> = TTable["columns"],
	>(
		dtoShape: TReturnValueShape,
	): Promise<
		ReadonlyArray<InferTableColumnRecordType<TReturnValueShape, "select">>
	> {
		return [] as never;
	}

	override async run(): Promise<void> {}

	protected override clone_<TSelf extends DeleteQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override clone_<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override clone_(): DeleteQueryBuilder<TTable> {
		const instance = new DeleteQueryBuilder(this.table_, this.trxOrAdapter_);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
