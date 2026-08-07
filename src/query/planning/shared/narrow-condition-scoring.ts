import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnIndexTypeEnum } from "../../../column/shared/enum";
import type { AndCondition, QueryCondition } from "../../conditions/where";
import {
	getColumnFromAnyQueryArgColumn,
	getPathFromAnyQueryArgColumn,
} from "../../shared/utils";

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

const IDX_TYPE_SCORES = {
	[ColumnIndexTypeEnum.Primary]: 100,
	[ColumnIndexTypeEnum.Unique]: 90,
	[ColumnIndexTypeEnum.Index]: 80,
	[ColumnIndexTypeEnum.MultiEntry]: 50,

	// These composites assume that the idx type has the condition's column leftmost
	[ColumnIndexTypeEnum.CompositePrimary]: 90,
	[ColumnIndexTypeEnum.CompositeIndex]: 70,
	[ColumnIndexTypeEnum.CompositeUnique]: 80,
	[ColumnIndexTypeEnum.NA]: 0,
} as const satisfies Record<ColumnIndexTypeEnum, number>;

const scoreCondition = (condition: QueryCondition): number => {
	const conditionScore = CONDITION_SCORES[condition.type];

	let idxTypeScore: number = IDX_TYPE_SCORES[ColumnIndexTypeEnum.NA];

	switch (condition.type) {
		case "eq":
		case "gt":
		case "lt":
		case "inArray":
		case "range": {
			const { columnLike_, type: type_ } = condition;

			const relevantIdx = getColumnFromAnyQueryArgColumn(columnLike_)[
				"~getQueryableIdx"
			](getPathFromAnyQueryArgColumn(columnLike_));

			if (relevantIdx) idxTypeScore = IDX_TYPE_SCORES[relevantIdx.type];

			// Penalized the score by 5 for every extra value beyond 2
			if (type_ === "inArray") {
				idxTypeScore -= Math.max(condition.value_.length - 2, 0) * 5;
			}

			break;
		}
		// These usually force a full scan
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
): QueryCondition => {
	const { conditions_ } = andCondition;

	let conditionAndScore: [QueryCondition, number] | undefined;

	for (const condition of conditions_.values()) {
		if (!conditionAndScore)
			conditionAndScore = [condition, scoreCondition(condition)];
		else {
			const score = scoreCondition(condition);

			if (score > conditionAndScore[1]) conditionAndScore = [condition, score];
		}
	}

	if (!conditionAndScore)
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InternalError,
			message: `No conditions present in logical condition '${andCondition.id}'`,
		});

	return conditionAndScore[0];
};
