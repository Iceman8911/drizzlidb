import type { StorageAdapter } from "@repo/adapter/base";
import {
	type AnyQueryCondtion,
	QueryConditionMethods,
} from "../../query/where/conditions";
import type { Table } from "../../table";
import type { QueryBuilderSelectReturnShape } from "./types";

export interface SharedQueryBuilderState {
	where: AnyQueryCondtion;
}

/** Contains common methods for the delete, insert, select, and update query builders */
export abstract class SharedQueryBuilder<const TTable extends Table> {
	protected _state: Partial<SharedQueryBuilderState> = {};

	constructor(
		protected readonly _table: TTable,
		protected readonly _adapter: StorageAdapter,
	) {}

	where<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
		condition: (helpers: QueryConditionMethods) => AnyQueryCondtion,
	): TSelf {
		const clone = this["_clone"]();

		clone._state.where = condition(QueryConditionMethods);

		return this;
	}

	/** ??? */
	prepare() {}

	/** Returns the inserted / selected / updated / deleted rows. */
	abstract returning<
		const TSelectObjectType extends QueryBuilderSelectReturnShape<
			TTable["cols"]
			//@ts-expect-error Inference limitation
		> = TTable["cols"],
	>(dtoShape: TSelectObjectType): Promise<ReadonlyArray<TSelectObjectType>>;

	/** Runs the built query without returning anything */
	abstract run(): Promise<void>;

	protected abstract _clone<TSelf extends SharedQueryBuilder<TTable>>(
		this: TSelf,
	): TSelf;
}
