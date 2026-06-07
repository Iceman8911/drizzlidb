import type { StorageAdapter } from "@repo/adapter/base";
import type {
	GreaterThanCondition,
	LessThanCondition,
	QueryCondition,
	QueryConditions,
} from "../conditions/where";

export type QueryNormalizerFunction = (
	conditions: QueryConditions,
	comparator: StorageAdapter["cmp"],
) => QueryConditions;

export const deduplicateRedundantConditions = (
	conditions: QueryConditions,
): QueryConditions => {
	const map = new Map<string, QueryCondition>();

	for (const condition of conditions) {
		if (!map.has(condition.id)) map.set(condition.id, condition);
	}

	return [...map.values()];
};

/** Given an array of conditions, it removes all nested "and"s / "or"s and flattens their conditions to one level */
export const expandNestedConditions = (
	conditions: QueryConditions,
	comparator: StorageAdapter["cmp"],
	type: "and" | "or",
): QueryConditions => {
	const expandedConditions: QueryCondition[] = [];

	for (const conditionToExpand of conditions) {
		if (conditionToExpand.type === "and") {
			expandedConditions.push(
				...expandNestedConditions(
					conditionToExpand.conditions,
					comparator,
					type,
				),
			);
		} else {
			expandedConditions.push(conditionToExpand);
		}
	}

	return expandedConditions;
};

export const deduplicatePartiallyBoundedRangeConditions = (
	conditions: QueryConditions,
	comparator: StorageAdapter["cmp"],
	conditionType: "and" | "or",
): QueryConditions => {
	const lowerBounds = new Map<string, GreaterThanCondition>();
	const upperBounds = new Map<string, LessThanCondition>();
	const otherConditions: QueryCondition[] = [];

	for (const condition of conditions) {
		if (condition.type === "gt") {
			const existing = lowerBounds.get(condition.columnLikeId);

			if (!existing) {
				lowerBounds.set(condition.columnLikeId, condition);
				continue;
			}

			const comparison = comparator(condition.value, existing.value);

			if (conditionType === "and") {
				// Pick the narrower range `and(gt(foo, 3), gte(foo, 5))` -> `gte(foo, 5)`
				if (comparison > 0) {
					lowerBounds.set(condition.columnLikeId, condition);
				} else if (comparison === 0) {
					// Since their values are equal, use the iterated condition if it's narrower / not-inclusive
					if (existing.inclusive && !condition.inclusive) {
						lowerBounds.set(condition.columnLikeId, condition);
					}
				}
			} else {
				// Pick the wider range `or(gt(foo, 3), gte(foo, 5))` -> `gt(foo, 3)`
				if (comparison < 0) {
					lowerBounds.set(condition.columnLikeId, condition);
				} else if (comparison === 0) {
					// Since their values are equal, use the iterated condition if it's wider / inclusive
					if (!existing.inclusive && condition.inclusive) {
						lowerBounds.set(condition.columnLikeId, condition);
					}
				}
			}

			continue;
		}

		if (condition.type === "lt") {
			const existing = upperBounds.get(condition.columnLikeId);

			if (!existing) {
				upperBounds.set(condition.columnLikeId, condition);
				continue;
			}

			const comparison = comparator(condition.value, existing.value);

			if (conditionType === "and") {
				// Pick the narrower range `and(lt(foo, 3), lte(foo, 5))` -> `lt(foo, 3)`
				if (comparison < 0) {
					upperBounds.set(condition.columnLikeId, condition);
				} else if (comparison === 0) {
					// Since their values are equal, use the iterated condition if it's narrower / not inclusive
					if (existing.inclusive && !condition.inclusive) {
						upperBounds.set(condition.columnLikeId, condition);
					}
				}
			} else {
				// Pick the wider range `or(lt(foo, 3), lte(foo, 5))` -> `lte(foo, 3)`
				if (comparison > 0) {
					upperBounds.set(condition.columnLikeId, condition);
				} else if (comparison === 0) {
					// Since their values are equal, use the iterated condition if it's wider / inclusive
					if (!existing.inclusive && condition.inclusive) {
						upperBounds.set(condition.columnLikeId, condition);
					}
				}
			}

			continue;
		}

		otherConditions.push(condition);
	}

	return otherConditions.concat(
		...lowerBounds.values(),
		...upperBounds.values(),
	);
};
