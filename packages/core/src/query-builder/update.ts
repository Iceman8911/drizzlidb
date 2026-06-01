import { clone } from "../shared/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/column";
import { SharedQueryBuilder } from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

export class UpdateQueryBuilder<
	const TTable extends Table,
> extends SharedQueryBuilder<TTable> {
	override async returning<
		const TSelectObjectType extends QueryBuilderSelectReturnShape<
			TTable["cols"]
			//@ts-expect-error Inference Limitation
		> = TTable["cols"],
	>(dtoShape: TSelectObjectType): Promise<ReadonlyArray<TSelectObjectType>> {
		return [];
	}

	override async run(): Promise<void> {}

	/** Define the update payload */
	set(values: InferTableColumnRecordType<TTable["cols"], "update">) {}

	protected override _clone<TSelf extends UpdateQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override _clone<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override _clone(): UpdateQueryBuilder<TTable> {
		const instance = new UpdateQueryBuilder(this._table, this._trxOrAdapter);

		instance._state = clone(this._state);

		return instance;
	}
}
