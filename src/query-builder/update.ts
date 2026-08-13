import type { GenericObject } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type {
	InferTableColumnRecordType,
	ReadonlyTableRecord,
} from "../table/shared/types/column";
import { QueryBuilder, type SharedQueryBuilderState } from "./base";
import type { QueryBuilderDataReturnShape } from "./shared/types";

interface UpdateQueryBuilderState extends SharedQueryBuilderState {
	set?: GenericObject;
}

export class UpdateQueryBuilder<
	const TTableRecord extends ReadonlyTableRecord,
> extends QueryBuilder<TTableRecord> {
	protected override state_: UpdateQueryBuilderState = {};

	override async returning<
		const TSelectObjectType extends QueryBuilderDataReturnShape<
			TTableRecord["cols"]
			//@ts-expect-error Inference Limitation
		> = TTableRecord["cols"],
	>(dtoShape: TSelectObjectType): Promise<ReadonlyArray<TSelectObjectType>> {
		return [];
	}

	override async run(): Promise<void> {}

	/** Define the update payload */
	set(
		values: InferTableColumnRecordType<TTableRecord["cols"], "update">,
	): UpdateQueryBuilder<TTableRecord> {
		this.protectState_("set");

		const clone = this.clone_();

		clone.state_.set = values;

		return clone;
	}

	protected override clone_<TSelf extends UpdateQueryBuilder<TTableRecord>>(
		this: TSelf,
	): TSelf;
	protected override clone_<TSelf extends QueryBuilder<TTableRecord>>(
		this: TSelf,
	): TSelf;
	protected override clone_(): UpdateQueryBuilder<TTableRecord> {
		const instance = new UpdateQueryBuilder(
			this.tableRecord_,
			this.transaction_,
		);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
