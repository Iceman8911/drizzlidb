import type { StorageTransaction } from "@/adapter/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import {
	type QueryCondition,
	QueryConditionMethods,
} from "../../query/conditions/where";
import type { GenericObject } from "../../shared/types/util";
import { isNotUndefined } from "../../shared/util";
import type { Table } from "../../table";
import type { InferTableColumnRecordType } from "../../table/shared/types/column";
import type {
	QueryBuilderSelectReturnShape,
	QueryTransactionOrAdapter,
} from "./types";

export interface SharedQueryBuilderState {
	where?: QueryCondition;
}

/** Contains common methods for the delete, insert, select, and update query builders */
export abstract class SharedQueryBuilder<const TTable extends Table> {
	protected state_: SharedQueryBuilderState = {};

	constructor(
		protected readonly table_: TTable,
		protected readonly trxOrAdapter_: QueryTransactionOrAdapter,
	) {}

	/** Define the filtering query.
	 *
	 * If this is not specified, all table rows will be matched.
	 */
	where<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
		condition: (ctx: {
			/** Helper reference to the columns of the table */
			cols: TTable["columns"];

			/** Helper methods for building up the query */
			helpers: QueryConditionMethods;
		}) => QueryCondition,
	): TSelf {
		this.protectState_("where");

		const clone = this.clone_();

		clone.state_.where = condition({
			cols: this.table_.columns,
			helpers: QueryConditionMethods,
		});

		return this;
	}

	/** ??? */
	prepare() {}

	/** Returns the inserted / selected / updated / deleted rows. */
	abstract returning<
		const TReturnValueShape extends QueryBuilderSelectReturnShape<
			TTable["columns"]
		> = TTable["columns"],
	>(
		dtoShape: TReturnValueShape,
	): Promise<
		ReadonlyArray<InferTableColumnRecordType<TReturnValueShape, "select">>
	>;

	/** Runs the built query without returning anything */
	abstract run(): Promise<void>;

	protected abstract clone_<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;

	/** If `dataShape` is `{ id: number(), fullName: string(), seed: bigint() }`, and `rowData` is `{ id: number(), name: string(), seed: bigint(), age: number(), email: string() }`, then we'll loop throw `dataShape` and construct a new object with the same keys (id, fullName, seed) and map over the right column data  (since column names are also their keys when fetched as a row.)
	 *
	 * @param rowData The data gotten from a table's row (after processing to deal with stuff like computed members)
	 */
	protected deriveReturnDataShape_<
		TReturnShape extends QueryBuilderSelectReturnShape<TTable["columns"]>,
	>(
		rowData: GenericObject,
		dataShape: TReturnShape,
	): InferTableColumnRecordType<TReturnShape, "select"> {
		const dataAfterApplyingNewShape: InferTableColumnRecordType<
			TReturnShape,
			"select"
		> = {} as never;

		let dataShapeKey: keyof typeof dataShape;

		for (dataShapeKey in dataShape) {
			// biome-ignore lint/style/noNonNullAssertion: <Thanks to the for loop, this will not be nullish>
			const columnInDataShape = dataShape[dataShapeKey]!;

			// Using the column's name, we can find the right value to map over
			const value = rowData[columnInDataShape.name];

			if (!isNotUndefined(value))
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InvalidQuery,
					message: `Column '${columnInDataShape.name}' from key '${String(dataShapeKey)}' doesn't exist in a row in table '${this.table_.name}'. Ensure that the custom return shape consists of columns that are from the table i.e don't use Orders.productId in a query for the Users table without a join.`,
				});

			//@ts-expect-error too javascripty for typescript
			dataAfterApplyingNewShape[dataShapeKey] = value;
		}

		return dataAfterApplyingNewShape;
	}

	/** Throws an error when necessary to protect the builder state from undesirable re-modification
	 *
	 * @name the name of the state prop that has been set, which should also match the corresponding method name that sets it
	 *
	 * @throws if the given state name has been set.
	 */
	protected protectState_<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
		//@ts-expect-error protected properties are unallowed to be called in arguments like this, but I kinda need it...
		name: keyof TSelf["state_"],
	): void;
	protected protectState_(name: keyof typeof this.state_) {
		if (this.state_[name])
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `The builder state for "${name}" has been set. Cannot call ".${name}()" more than once`,
			});
	}

	protected async runQueryOnTable_<TReturnVal>(
		cb: (trx: StorageTransaction) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		if (this.trxOrAdapter_.type === "trx") return cb(this.trxOrAdapter_.trx);
		else
			return this.trxOrAdapter_.adapter.trx(
				[this.table_.name],
				"readwrite",
				cb,
			);
	}
}
