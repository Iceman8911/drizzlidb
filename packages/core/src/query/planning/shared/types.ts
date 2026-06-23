import type { StorageTable, StorageTransaction } from "@repo/adapter/base";
import type { BaseColumn } from "../../../column/base";
import type {
	QueryCondition,
	ValueComparisonCondition,
} from "../../conditions/where";

interface BaseQueryConfig {
	limit: number | undefined;
	offset: number | undefined;
}

export interface QueryConditionExecutorCtx<TCondition extends QueryCondition>
	extends BaseQueryConfig {
	query: TCondition;
	trx: StorageTransaction;
}

export type QueryExecutor<
	TCondition extends QueryCondition = QueryCondition,
	TReturnType = unknown,
> = (ctx: QueryConditionExecutorCtx<TCondition>) => Promise<TReturnType>;

interface BaseIdxHandlerCtx<TCondition extends ValueComparisonCondition>
	extends BaseQueryConfig {
	column: BaseColumn;
	path: string | undefined;
	query: TCondition;
	table: StorageTable;
}

interface NonPrimaryIdxHandlerCtx<TCondition extends ValueComparisonCondition>
	extends BaseIdxHandlerCtx<TCondition> {
	idxName: string;
}

export interface CreateValueComparisonConditionExecutorCtx<
	TCondition extends ValueComparisonCondition,
	TReturnType = unknown,
> {
	onCompositeIdx: (
		ctx: NonPrimaryIdxHandlerCtx<TCondition>,
	) => Promise<TReturnType>;
	onCompositePrimary: (
		ctx: BaseIdxHandlerCtx<TCondition>,
	) => Promise<TReturnType>;
	onFullScan: (ctx: BaseIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
	onIdx: (ctx: NonPrimaryIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
	onPrimary: (ctx: BaseIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
}
