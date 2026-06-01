import { clone } from "../shared/util";
import type { Table } from "../table";
import { SharedQueryBuilder } from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

export class DeleteQueryBuilder<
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

	protected override _clone<TSelf extends DeleteQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override _clone<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override _clone(): DeleteQueryBuilder<TTable> {
		const instance = new DeleteQueryBuilder(this._table, this._trxOrAdapter);

		instance._state = clone(this._state);

		return instance;
	}
}
