import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type { Column } from "../column/base";
import type { InferColumnInsertTypeAsObject } from "../column/shared/types/column-helpers";
import type { GenericObject } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/types/column";
import {
	SharedQueryBuilder,
	type SharedQueryBuilderState,
} from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

type OnConflictConfig<TColumn extends Column = Column> =
	| { do: "nothing" }
	| {
			do: "update";
			target: TColumn;
			set: InferColumnInsertTypeAsObject<TColumn>;
	  };

interface InsertQueryBuilderState extends SharedQueryBuilderState {
	onConflict?: OnConflictConfig;
	values?: ReadonlyArray<GenericObject>;
}

export class InsertQueryBuilder<
	const TTable extends Table,
	const TInputObjectType extends InferTableColumnRecordType<
		TTable["columns"],
		"insert"
	> = InferTableColumnRecordType<TTable["columns"], "insert">,
> extends SharedQueryBuilder<TTable> {
	protected override state_: InsertQueryBuilderState = {};

	/** What to do upon conflicts? */
	onConflict<const TColumnToUpdate extends Column>(
		config: OnConflictConfig<TColumnToUpdate>,
	): InsertQueryBuilder<TTable> {
		this.protectState_("onConflict");

		const clone = this.clone_();

		clone.state_.onConflict = config;

		return clone;
	}

	override async returning<
		const TReturnValueShape extends QueryBuilderSelectReturnShape<
			TTable["columns"]
		> = TTable["columns"],
	>(
		dtoShape: TReturnValueShape,
	): Promise<InferTableColumnRecordType<TReturnValueShape, "select">> {
		return [] as never;
	}

	override async run(): Promise<void> {}

	/** Insert values in bulk */
	values(
		...values: ReadonlyArray<TInputObjectType>
	): InsertQueryBuilder<TTable> {
		this.protectState_("values");

		const clone = this.clone_();

		clone.state_.values = values;

		return clone;
	}

	protected override clone_<TSelf extends InsertQueryBuilder<TTable>>(): TSelf;
	protected override clone_<TSelf extends SharedQueryBuilder<TTable>>(): TSelf;
	protected override clone_(): InsertQueryBuilder<TTable> {
		const instance = new InsertQueryBuilder(this.table_, this.trxOrAdapter_);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
