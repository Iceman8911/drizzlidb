import type { StorageTable, StorageTransaction } from "@/adapter/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type {
	QueryCondition,
	ValueComparisonCondition,
} from "../../conditions/where";

interface BaseQueryConfig {
	limit_?: number;
	offset_?: number;
}

export interface QueryConditionExecutorCtx<TCondition extends QueryCondition>
	extends BaseQueryConfig {
	query_: TCondition;
	trx_: StorageTransaction;
}

export type QueryExecutor<
	TCondition extends QueryCondition = QueryCondition,
	TReturnType = unknown,
> = (ctx: QueryConditionExecutorCtx<TCondition>) => Promise<TReturnType>;

interface BaseIdxHandlerCtx<TCondition extends ValueComparisonCondition>
	extends BaseQueryConfig {
	adapterTable_: StorageTable;
	columnLike_: ColumnLike;
	queryCondition_: TCondition;
}

interface NonPrimaryIdxHandlerCtx<TCondition extends ValueComparisonCondition>
	extends BaseIdxHandlerCtx<TCondition> {
	idxName_: string;
}

export interface CreateValueComparisonConditionExecutorCtx<
	TCondition extends ValueComparisonCondition,
	TReturnType = unknown,
> {
	onCompositeIdx_: (
		ctx: NonPrimaryIdxHandlerCtx<TCondition>,
	) => Promise<TReturnType>;
	onCompositePrimary_: (
		ctx: BaseIdxHandlerCtx<TCondition>,
	) => Promise<TReturnType>;
	onFullScan_: (ctx: BaseIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
	onIdx_: (ctx: NonPrimaryIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
	onPrimary_: (ctx: BaseIdxHandlerCtx<TCondition>) => Promise<TReturnType>;
}
