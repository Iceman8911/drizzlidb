import type { ColumnLikeId } from "@/column/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import {
	AndCondition,
	OrCondition,
	type QueryCondition,
} from "../../conditions/where";
import { normalizeAndCondition } from "../and";
import { normalizeInArrayCondition } from "../inArray";
import { normalizeNotCondition } from "../not";
import { normalizeOrCondition } from "../or";

type LogicalCondition = AndCondition | OrCondition;

const getErr = (
	condition: QueryCondition,
	logicalCondition: LogicalCondition,
) =>
	new DrizzlidbError({
		// InternalError > InvalidQuery since this is a bug from the library itself
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Nested "${logicalCondition.type}" conditions should be flattened. Got "${condition.id}" in "${logicalCondition.id}"`,
	});

export function normalizeOtherRelevantConditionsInLogicalComparisonCondition(
	logicalCondition: AndCondition,
): AndCondition;
export function normalizeOtherRelevantConditionsInLogicalComparisonCondition(
	logicalCondition: OrCondition,
): OrCondition;
export function normalizeOtherRelevantConditionsInLogicalComparisonCondition(
	logicalCondition: LogicalCondition,
): LogicalCondition {
	const isParentAndCondition = logicalCondition.type === "and";
	const isParentOrCondition = !isParentAndCondition;

	const normalizedConditions: QueryCondition[] = [];

	for (const condition of logicalCondition.conditions_.values()) {
		switch (condition.type) {
			case "or": {
				// Nested `or`s should've been flattened beforehand
				if (isParentOrCondition) throw getErr(condition, logicalCondition);
				else {
					const normalized = normalizeOrCondition(condition);
					if (normalized) normalizedConditions.push(normalized);
				}
				break;
			}
			case "not": {
				const normalized = normalizeNotCondition(condition);
				if (normalized) normalizedConditions.push(normalized);
				break;
			}
			case "and": {
				// Nested `and`s should've been flattened beforehand
				if (isParentAndCondition) throw getErr(condition, logicalCondition);
				else {
					const normalized = normalizeAndCondition(condition);
					if (normalized) normalizedConditions.push(normalized);
				}
				break;
			}
			case "inArray": {
				const normalized = normalizeInArrayCondition(condition);
				if (normalized) normalizedConditions.push(normalized);

				break;
			}
			case "eq":
			case "gt":
			case "lt":
			case "like":
			case "range":
			case "isNull":
			case "custom":
			case "has":
			case "hasGt":
			case "hasLt":
			case "hasBetween":
				normalizedConditions.push(condition);
				break;
			default:
				throw DrizzlidbError.fromNever(condition);
		}
	}

	return isParentAndCondition
		? new AndCondition(normalizedConditions)
		: new OrCondition(normalizedConditions);
}

export function* chainValueConditonMapKeys(
	...conditionMaps: ReadonlyArray<ReadonlyMap<ColumnLikeId, unknown>>
): Generator<ColumnLikeId> {
	for (const conditionMap of conditionMaps) {
		yield* conditionMap.keys();
	}
}
