import type { BaseColumn } from "../../column/base";
import type { ColumnHelper_InferSelectObjectType } from "../../column/shared/column-helpers";
import {
	type InferColumnFromAnyQueryArgColumn,
	path,
	type QueryArgColumnWithPath,
} from "../shared/utils";

// All Condtions should logically resolve to a boolean value

// TODO: Allow custom js callbacks

interface LogicalComparisonCondtion {
	op1: AnyQueryCondtion;
	op2: AnyQueryCondtion;
}

interface AndCondition extends LogicalComparisonCondtion {
	type: "and";
}

interface OrCondition extends LogicalComparisonCondtion {
	type: "or";
}

interface ValueComparisonCondtion {
	columnLike: QueryArgColumnWithPath;
	value: unknown;
}

interface EqualityCondtion extends ValueComparisonCondtion {
	type: "eq";
}

interface GreaterThanCondtion extends ValueComparisonCondtion {
	type: "gt";
}

interface GreaterThanOrEqualCondtion extends ValueComparisonCondtion {
	type: "gte";
}

interface LessThanCondtion extends ValueComparisonCondtion {
	type: "lt";
}

interface LessThanOrEqualCondtion extends ValueComparisonCondtion {
	type: "lte";
}

interface NegationCondtion {
	op: AnyQueryCondtion;
	type: "not";
}

export type AnyQueryCondtion =
	| AndCondition
	| OrCondition
	| EqualityCondtion
	| GreaterThanCondtion
	| GreaterThanOrEqualCondtion
	| LessThanCondtion
	| LessThanOrEqualCondtion
	| NegationCondtion;

type InferColumnSelectType<TColumnLike extends QueryArgColumnWithPath> =
	ColumnHelper_InferSelectObjectType<
		InferColumnFromAnyQueryArgColumn<TColumnLike>
	>;

const eq = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): EqualityCondtion => ({ columnLike, type: "eq", value });

const gt = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanCondtion => ({ columnLike, type: "gt", value });

const gte = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanOrEqualCondtion => ({ columnLike, type: "gte", value });

const lt = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanCondtion => ({ columnLike, type: "lt", value });

const lte = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanOrEqualCondtion => ({ columnLike, type: "lte", value });

const and = (op1: AnyQueryCondtion, op2: AnyQueryCondtion): AndCondition => ({
	op1,
	op2,
	type: "and",
});

const or = (op1: AnyQueryCondtion, op2: AnyQueryCondtion): OrCondition => ({
	op1,
	op2,
	type: "or",
});

const not = (op: AnyQueryCondtion): NegationCondtion => ({ op, type: "not" });

export const QueryConditionMethods = {
	and,
	eq,
	gt,
	gte,
	lt,
	lte,
	not,
	or,
	path,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
