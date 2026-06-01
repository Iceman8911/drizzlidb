import type { ColumnHelper_InferSelectObjectType } from "../../column/shared/column-helpers";
import {
	type InferColumnFromAnyQueryArgColumn,
	path,
	type QueryArgColumnWithPath,
} from "../shared/utils";

// All Conditions should logically resolve to a boolean value

// TODO: Allow custom js callbacks

interface LogicalComparisonCondition {
	op1: AnyQueryCondition;
	op2: AnyQueryCondition;
}

interface AndCondition extends LogicalComparisonCondition {
	type: "and";
}

interface OrCondition extends LogicalComparisonCondition {
	type: "or";
}

interface ValueComparisonCondition {
	columnLike: QueryArgColumnWithPath;
	value: unknown;
}

interface EqualityCondition extends ValueComparisonCondition {
	type: "eq";
}

interface GreaterThanCondition extends ValueComparisonCondition {
	type: "gt";
}

interface GreaterThanOrEqualCondition extends ValueComparisonCondition {
	type: "gte";
}

interface LessThanCondition extends ValueComparisonCondition {
	type: "lt";
}

interface LessThanOrEqualCondition extends ValueComparisonCondition {
	type: "lte";
}

interface InArrayCondition extends ValueComparisonCondition {
	type: "inArray";
	value: ReadonlyArray<unknown>;
}

interface NegationCondition {
	op: AnyQueryCondition;
	type: "not";
}

export type AnyQueryCondition =
	| AndCondition
	| OrCondition
	| EqualityCondition
	| GreaterThanCondition
	| GreaterThanOrEqualCondition
	| LessThanCondition
	| LessThanOrEqualCondition
	| InArrayCondition
	| NegationCondition;

type InferColumnSelectType<TColumnLike extends QueryArgColumnWithPath> =
	ColumnHelper_InferSelectObjectType<
		InferColumnFromAnyQueryArgColumn<TColumnLike>
	>;

const eq = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): EqualityCondition => ({ columnLike, type: "eq", value });

const gt = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanCondition => ({ columnLike, type: "gt", value });

const gte = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanOrEqualCondition => ({ columnLike, type: "gte", value });

const lt = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanCondition => ({ columnLike, type: "lt", value });

const lte = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanOrEqualCondition => ({ columnLike, type: "lte", value });

const inArray = <TColumnLike extends QueryArgColumnWithPath>(
	columnLike: TColumnLike,
	value: ReadonlyArray<InferColumnSelectType<TColumnLike>>,
): InArrayCondition => ({ columnLike, type: "inArray", value });

const and = (op1: AnyQueryCondition, op2: AnyQueryCondition): AndCondition => ({
	op1,
	op2,
	type: "and",
});

const or = (op1: AnyQueryCondition, op2: AnyQueryCondition): OrCondition => ({
	op1,
	op2,
	type: "or",
});

const not = (op: AnyQueryCondition): NegationCondition => ({ op, type: "not" });

export const QueryConditionMethods = {
	and,
	eq,
	gt,
	gte,
	inArray,
	lt,
	lte,
	not,
	or,
	path,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
