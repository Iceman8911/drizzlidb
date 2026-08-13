import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import type { AtLeastOne } from "@/shared/types/util";
import {
	type OrderByCondition,
	QueryOrderMethods,
} from "../query/conditions/order-by";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type {
	InferTableColumnRecordType,
	ReadonlyTableRecord,
} from "../table/shared/types/column";
import { QueryBuilder, type SharedQueryBuilderState } from "./base";
import type { QueryBuilderDataReturnShape } from "./shared/types";

interface SelectQueryBuilderState extends SharedQueryBuilderState {
	limit?: number;
	offset?: number;
	orderBy?: ReadonlyArray<OrderByCondition>;
}

export class SelectQueryBuilder<
	const TTableRecord extends ReadonlyTableRecord,
	const TReturnShape extends QueryBuilderDataReturnShape<
		TTableRecord["columns"]
	> = TTableRecord["columns"],
	// Generic helpers
	const TReturnShapeType extends InferTableColumnRecordType<
		TReturnShape,
		"select"
	> = InferTableColumnRecordType<TReturnShape, "select">,
> extends QueryBuilder<TTableRecord> {
	protected override state_: SelectQueryBuilderState = {};

	constructor(
		table_: TTableRecord,
		adapter: StorageAdapter,
		transaction?: StorageTransaction,

		/** The DTO format to return at the end of the query
		 *
		 * @default the column record of the given table
		 */
		protected readonly shape_: TReturnShape = table_.columns as TReturnShape,
	) {
		super(table_, adapter, transaction);
	}

	// as() {}

	/** Returns an array of all rows matching the built query */
	async all(): Promise<ReadonlyArray<TReturnShapeType>> {
		return [];
	}

	/** Returns the number of all rows matching the built query.
	 *
	 * Will likely be more efficient than querying for an raay and only reading it's length.
	 */
	async count(): Promise<number> {
		return 0;
	}

	// crossJoin() {}

	/** Returns the first row matching the built query */
	async get(): Promise<TReturnShapeType | undefined> {
		return;
	}

	// groupBy() {}

	// having() {}

	// innerJoin() {}

	// leftJoin() {}

	/** If the terminal method returns an array, caps it's maximum size */
	limit(limit: number): SelectQueryBuilder<TTableRecord, TReturnShape> {
		this.protectState_("limit");

		const clone = this.clone_();

		clone.state_.limit = limit;

		return clone;
	}

	/** Skips the given amount of rows before the query is applied. */
	offset(offset: number): SelectQueryBuilder<TTableRecord, TReturnShape> {
		this.protectState_("offset");

		const clone = this.clone_();

		clone.state_.offset = offset;

		return clone;
	}

	/** If the terminal method returns an array, sorts it based off the given rules.
	 *
	 * Rules are prioritized in order of insertion and is most prioritzed at the start.
	 */
	orderBy(
		orderRules: (ctx: {
			/** Helper reference to the columns of the table */
			cols: TTableRecord["columns"];

			/** Helper methods for ordering results */
			helpers: QueryOrderMethods;
		}) => ReadonlyArray<OrderByCondition>,
	): SelectQueryBuilder<TTableRecord, TReturnShape> {
		this.protectState_("orderBy");

		const clone = this.clone_();

		clone.state_.orderBy = orderRules({
			cols: this.tableRecord_.columns,
			helpers: QueryOrderMethods,
		});

		return clone;
	}

	/** Same behaviour with `.all()` */
	override async returning<
		const TReturnValueShape extends QueryBuilderDataReturnShape<
			TTableRecord["columns"]
		> = TTableRecord["columns"],
	>(
		dtoShape: TReturnValueShape,
	): Promise<
		ReadonlyArray<InferTableColumnRecordType<TReturnValueShape, "select">>
	> {
		return [] as never;
	}

	override async run(): Promise<void> {}

	// rightJoin() {}

	async *scan(): AsyncGenerator<TReturnShapeType> {
		yield {} as TReturnShapeType;
	}

	protected override clone_<
		TSelf extends SelectQueryBuilder<TTableRecord, TReturnShape>,
	>(): TSelf;
	protected override clone_<TSelf extends QueryBuilder<TTableRecord>>(): TSelf;
	protected override clone_(): SelectQueryBuilder<TTableRecord, TReturnShape> {
		const instance = new SelectQueryBuilder(
			this.tableRecord_,
			this.transaction_,
			this.shape_,
		);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
