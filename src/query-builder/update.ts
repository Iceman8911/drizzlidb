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
	protected override state_: UpdateQueryBuilderState = {};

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
		this.protectState_("set");

		const clone = this.clone_();

		clone.state_.set = values;

		return clone;
	}

	protected override clone_<TSelf extends UpdateQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override clone_<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
	protected override clone_(): UpdateQueryBuilder<TTable> {
		const instance = new UpdateQueryBuilder(this.table_, this.trxOrAdapter_);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
