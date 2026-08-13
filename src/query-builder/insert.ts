import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type { Column } from "../column/base";
import type { InferColumnInsertTypeAsObject } from "../column/shared/types/column-helpers";
import type { AtLeastOne, GenericObject } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type {
	InferTableColumnRecordType,
	ReadonlyTableRecord,
} from "../table/shared/types/column";
import { QueryBuilder, type SharedQueryBuilderState } from "./base";
import type { QueryBuilderDataReturnShape } from "./shared/types";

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
	const TTableRecord extends ReadonlyTableRecord,
	const TInputObjectType extends InferTableColumnRecordType<
		TTableRecord["columns"],
		"insert"
	> = InferTableColumnRecordType<TTableRecord["columns"], "insert">,
> extends QueryBuilder<TTableRecord> {
	protected override state_: InsertQueryBuilderState = {};

	/** What to do upon conflicts? */
	onConflict<const TColumnToUpdate extends Column>(
		config: OnConflictConfig<TColumnToUpdate>,
	): InsertQueryBuilder<TTableRecord> {
		this.protectState_("onConflict");

		const clone = this.clone_();

		clone.state_.onConflict = config;

		return clone;
	}

	override async returning<
		const TReturnValueShape extends QueryBuilderDataReturnShape<
			TTableRecord["columns"]
		> = TTableRecord["columns"],
	>(
		dtoShape: TReturnValueShape,
	): Promise<InferTableColumnRecordType<TReturnValueShape, "select">> {
		return [] as never;
	}

	override async run(): Promise<void> {}

	/** Insert values in bulk */
	values(
		...values: ReadonlyArray<TInputObjectType>
	): InsertQueryBuilder<TTableRecord> {
		this.protectState_("values");

		const clone = this.clone_();

		clone.state_.values = values;

		return clone;
	}

	protected override clone_<
		TSelf extends InsertQueryBuilder<TTableRecord>,
	>(): TSelf;
	protected override clone_<TSelf extends QueryBuilder<TTableRecord>>(): TSelf;
	protected override clone_(): InsertQueryBuilder<TTableRecord> {
		const instance = new InsertQueryBuilder(
			this.tableRecord_,
			this.transaction_,
		);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
