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
	protected override _state: SelectQueryBuilderState = {};

	constructor(
		_table: TTable,
		_trxOrAdpter: QueryTransactionOrAdapter,

		/** The DTO format to return at the end of the query
		 *
		 * @default the column record of the given table
		 */
		protected readonly _shape: TReturnShape = _table.columns as TReturnShape,
	) {
		super(_table, _trxOrAdpter);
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
		this._protectState("limit");

		const clone = this._clone();

		clone._state.limit = limit;

		return clone;
	}

	/** Skips the given amount of rows before the query is applied. */
	offset(offset: number): SelectQueryBuilder<TTable, TReturnShape> {
		this._protectState("offset");

		const clone = this._clone();

		clone._state.offset = offset;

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
		this._protectState("orderBy");

		const clone = this._clone();

		clone._state.orderBy = orderRules({
			cols: this._table.columns,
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

	protected override _clone<
		TSelf extends SelectQueryBuilder<TTable, TReturnShape>,
	>(): TSelf;
	protected override _clone<TSelf extends SharedQueryBuilder<TTable>>(): TSelf;
	protected override _clone(): SelectQueryBuilder<TTable, TReturnShape> {
		const instance = new SelectQueryBuilder(
			this._table,
			this._trxOrAdapter,
			this._shape,
		);

		instance._state = clone(this._state);

		return instance;
	}
}
