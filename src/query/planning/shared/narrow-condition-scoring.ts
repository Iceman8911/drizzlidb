import { DrizzlidbError } from "@/error";
import { createInvalidQueryError } from "@/shared/error";
import { isNotUndefined } from "@/shared/util";
import type { Table } from "@/table";
import { IdxBuilderTypeEnum } from "@/table/index-builder";
import type { AndCondition, QueryCondition } from "../../conditions/where";
import { findBestQueryableIndexForColumnLike } from "./index-optimization";

const CONDITION_SCORES = {
	// Nested `and`s should've normalized away before this stage so the score is meaningless
	and: 0,

	eq: 100,
	gt: 80,
	inArray: 70,

	// These 2 usually force a full scan :p
	isNull: 0,
	like: 0,

	lt: 80,
	not: 20,
	or: 50,
	range: 90,
} as const satisfies Record<QueryCondition["type"], number>;

const INDEX_TYPE_SCORES = {
	[IdxBuilderTypeEnum.PK]: 100,
	[IdxBuilderTypeEnum.Uniq]: 90,
	[IdxBuilderTypeEnum.Idx]: 80,
	[IdxBuilderTypeEnum.MultiEntry]: 50,
} as const satisfies Record<IdxBuilderTypeEnum, number>;

/** Condition's column-like is leftmost in composite index */
const COMPOSITE_INDEX_SCORE_REDUCTION_WHEN_DIRECTLY_QUERYABLE = 25;

/** Condition's column-like is not leftmost in composite index */
const COMPOSITE_INDEX_SCORE_REDUCTION_WHEN_INDIRECTLY_QUERYABLE = 50;

/** The farther a column-like is from the leftmost element, the less desirable it is */
const COMPOSITE_INDEX_SCORE_REDUCTION_PER_GAP_BETWEEN_LEFTMOST_INDEX = 2.5;

const scoreCondition = (condition: QueryCondition, table: Table): number => {
	const conditionScore = CONDITION_SCORES[condition.type];

	let idxTypeScore = 0;

	switch (condition.type) {
		case "eq":
		case "gt":
		case "lt":
		case "inArray":
		case "range": {
			const { columnLike_, type: type_ } = condition;

			const bestQueryableIndex = findBestQueryableIndexForColumnLike(
				columnLike_,
				table,
			);

			if (bestQueryableIndex) {
				const { index_, columnPositionInCompositeIndex_ } = bestQueryableIndex;

				const baselineIndexScoreBuff = INDEX_TYPE_SCORES[index_.type];

				const isCompositeIndexAndDirectlyQueryable =
					columnPositionInCompositeIndex_ === 0;

				const isColumnPositionInCompositeIndexDefined = isNotUndefined(
					columnPositionInCompositeIndex_,
				);

				const isCompositeIndexAndIndirectlyQueryable =
					isColumnPositionInCompositeIndexDefined &&
					columnPositionInCompositeIndex_ > 0;

				// Penalty for having the column's position far from 0, and as such, progressively less useful in general
				const compositeIndexScorePenaltyForMoreRightmostColumnPositions =
					isColumnPositionInCompositeIndexDefined
						? columnPositionInCompositeIndex_ *
							COMPOSITE_INDEX_SCORE_REDUCTION_PER_GAP_BETWEEN_LEFTMOST_INDEX
						: 0;

				idxTypeScore =
					baselineIndexScoreBuff -
					(isCompositeIndexAndDirectlyQueryable
						? COMPOSITE_INDEX_SCORE_REDUCTION_WHEN_DIRECTLY_QUERYABLE
						: 0) -
					(isCompositeIndexAndIndirectlyQueryable
						? COMPOSITE_INDEX_SCORE_REDUCTION_WHEN_INDIRECTLY_QUERYABLE
						: 0) -
					compositeIndexScorePenaltyForMoreRightmostColumnPositions;
			}

			// Penalized the score by 5 for every extra value beyond 2
			if (type_ === "inArray") {
				idxTypeScore -= Math.max(condition.value_.length - 2, 0) * 5;
			}

			break;
		}
		// These usually force a full scan so no index score buff
		case "like":
		case "isNull":

		case "and":
		case "or":
		case "not":
			break;
		default:
			throw DrizzlidbError.fromNever(condition);
	}

	return conditionScore + idxTypeScore;
};

/** Best-effort heuristic check to get the condition that will likely match the least amount of rows in a table.
 *
 * Used in `and` conditions to determine the best query to execute, so that other conditions can be filtered on it.
 *
 * @throws if there are no conditions
 */
export const getNarrowestCondition = (
	andCondition: AndCondition,
	table: Table,
): QueryCondition => {
	const { conditions_ } = andCondition;

	let conditionAndScore: [QueryCondition, number] | undefined;

	for (const condition of conditions_.values()) {
		if (!conditionAndScore)
			conditionAndScore = [condition, scoreCondition(condition, table)];
		else {
			const score = scoreCondition(condition, table);

			if (score > conditionAndScore[1]) conditionAndScore = [condition, score];
		}
	}

	if (!conditionAndScore)
		throw createInvalidQueryError(
			`No conditions present in logical condition '${andCondition.id}'`,
		);

	return conditionAndScore[0];
};
