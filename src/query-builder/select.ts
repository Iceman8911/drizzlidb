import {
	QueryOrderMethods,
	type QueryOrderShape,
} from "../query/conditions/order-by";
import { clone } from "../shared/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/types/column";
import {
	SharedQueryBuilder,
	type SharedQueryBuilderState,
} from "./shared/builder";
import type {
	QueryBuilderSelectReturnShape,
	QueryTransactionOrAdapter,
} from "./shared/types";

interface SelectQueryBuilderState extends SharedQueryBuilderState {
	limit?: number;
	offset?: number;
	orderBy?: ReadonlyArray<QueryOrderShape>;
}

export class SelectQueryBuilder<
	const TTable extends Table,
	const TReturnShape extends QueryBuilderSelectReturnShape<
		TTable["columns"]
	> = //@ts-expect-error Inference Limitation
	TTable["columns"],
	// Generic helpers
	const TReturnShapeType extends InferTableColumnRecordType<
		TReturnShape,
		"select"
	> = InferTableColumnRecordType<TReturnShape, "select">,
> extends SharedQueryBuilder<TTable> {
	protected override state_: SelectQueryBuilderState = {};

	constructor(
		table_: TTable,
		trxOrAdapter_: QueryTransactionOrAdapter,

		/** The DTO format to return at the end of the query
		 *
		 * @default the column record of the given table
		 */
		protected readonly shape_: TReturnShape = table_.columns as TReturnShape,
	) {
		super(table_, trxOrAdapter_);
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
	limit(limit: number): SelectQueryBuilder<TTable, TReturnShape> {
		this.protectState_("limit");

		const clone = this.clone_();

		clone.state_.limit = limit;

		return clone;
	}

	/** Skips the given amount of rows before the query is applied. */
	offset(offset: number): SelectQueryBuilder<TTable, TReturnShape> {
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
			cols: TTable["columns"];

			/** Helper methods for ordering results */
			helpers: QueryOrderMethods;
		}) => ReadonlyArray<QueryOrderShape>,
	): SelectQueryBuilder<TTable, TReturnShape> {
		this.protectState_("orderBy");

		const clone = this.clone_();

		clone.state_.orderBy = orderRules({
			cols: this.table_.columns,
			helpers: QueryOrderMethods,
		});

		return clone;
	}

	/** Same behaviour with `.all()` */
	override async returning<
		const TSelectObjectType extends QueryBuilderSelectReturnShape<
			TTable["columns"]
			//@ts-expect-error ts-limitation
		> = TTable["columns"],
	>(dtoShape: TSelectObjectType): Promise<ReadonlyArray<TSelectObjectType>> {
		return [];
	}

	override async run(): Promise<void> {}

	// rightJoin() {}

	async *scan(): AsyncGenerator<TReturnShapeType> {
		yield {} as TReturnShapeType;
	}

	protected override clone_<
		TSelf extends SelectQueryBuilder<TTable, TReturnShape>,
	>(): TSelf;
	protected override clone_<TSelf extends SharedQueryBuilder<TTable>>(): TSelf;
	protected override clone_(): SelectQueryBuilder<TTable, TReturnShape> {
		const instance = new SelectQueryBuilder(
			this.table_,
			this.trxOrAdapter_,
			this.shape_,
		);

		instance.state_ = clone(this.state_);

		return instance;
	}
}
