import type { GenericObject } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/types/column";
import {
	SharedQueryBuilder,
	type SharedQueryBuilderState,
} from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

interface UpdateQueryBuilderState extends SharedQueryBuilderState {
	set?: GenericObject;
}

export class UpdateQueryBuilder<
	const TTable extends Table,
> extends SharedQueryBuilder<TTable> {
	protected override _state: UpdateQueryBuilderState = {};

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
	set(
		values: InferTableColumnRecordType<TTable["cols"], "update">,
	): UpdateQueryBuilder<TTable> {
		this._protectState("set");

		const clone = this._clone();

		clone._state.set = values;

		return clone;
	}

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
