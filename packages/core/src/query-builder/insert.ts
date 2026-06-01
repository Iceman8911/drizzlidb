import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { BaseColumn } from "../column/base";
import type { ColumnHelper_InferInsertObjectType } from "../column/shared/column-helpers";
import type { GenericObject } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/column";
import {
	SharedQueryBuilder,
	type SharedQueryBuilderState,
} from "./shared/builder";
import type { QueryBuilderSelectReturnShape } from "./shared/types";

type OnConflictConfig<TColumn extends BaseColumn = BaseColumn> =
	| { do: "nothing" }
	| {
			do: "update";
			target: TColumn;
			set: ColumnHelper_InferInsertObjectType<TColumn>;
	  };

interface InsertQueryBuilderState extends SharedQueryBuilderState {
	onConflict?: OnConflictConfig;
	values?: ReadonlyArray<GenericObject>;
}

export class InsertQueryBuilder<
	const TTable extends Table,
	const TInputObjectType extends InferTableColumnRecordType<
		TTable["cols"],
		"insert"
	> = InferTableColumnRecordType<TTable["cols"], "insert">,
> extends SharedQueryBuilder<TTable> {
	protected override _state: InsertQueryBuilderState = {};

	/** What to do upon conflicts? */
	onConflict<const TColumnToUpdate extends BaseColumn>(
		config: OnConflictConfig<TColumnToUpdate>,
	): InsertQueryBuilder<TTable> {
		this._protectState("onConflict");

		const clone = this._clone();

		clone._state.onConflict = config;

		return clone;
	}

	override async returning<
		const TSelectObjectType extends QueryBuilderSelectReturnShape<
			TTable["cols"]
			//@ts-expect-error Inference Limitation
		> = TTable["cols"],
	>(dtoShape: TSelectObjectType): Promise<ReadonlyArray<TSelectObjectType>> {
		return [];
	}

	override async run(): Promise<void> {}

	/** Insert values in bulk */
	values(
		...values: ReadonlyArray<TInputObjectType>
	): InsertQueryBuilder<TTable> {
		this._protectState("values");

		const clone = this._clone();

		clone._state.values = values;

		return clone;
	}

	protected override _clone<TSelf extends InsertQueryBuilder<TTable>>(): TSelf;
	protected override _clone<TSelf extends SharedQueryBuilder<TTable>>(): TSelf;
	protected override _clone(): InsertQueryBuilder<TTable> {
		const instance = new InsertQueryBuilder(this._table, this._trxOrAdapter);

		instance._state = clone(this._state);

		return instance;
	}
}
