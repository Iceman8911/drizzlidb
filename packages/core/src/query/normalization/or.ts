import type { StorageAdapter } from "@repo/adapter/base";
import {
	type GreaterThanCondition,
	type LessThanCondition,
	OrCondition,
	type QueryCondition,
} from "../conditions/where";
import {
	deduplicatePartiallyBoundedRangeConditions,
	expandNestedConditions,
} from "./shared/range";
import type { QueryNormalizerFunction } from "./shared/types";
import { deduplicateRedundantConditions } from "./shared/util";

/**
 * if there exists at least one `gt` / `gte` condition and at least one `lt` / `lte` condition, both of which targeting the **same column**, where the `gt` / `gte` condition's comparison value is **smaller** than the `lt` / `lte` condition, the range will match all rows in the table and is effectively useless.
 */
const removeUselessPartiallyBoundedRangeConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) => {
	const ranges = new Map<
		string,
		{ gt?: GreaterThanCondition; lt?: LessThanCondition }
	>();
	const filteredConditions: QueryCondition[] = [];

	for (const iteratedCondition of conditions) {
		if (iteratedCondition.type === "gt" || iteratedCondition.type === "lt") {
			const existing = ranges.get(iteratedCondition.columnLikeId) ?? {};

			if (iteratedCondition.type === "gt") {
				existing.gt = iteratedCondition;
			} else {
				existing.lt = iteratedCondition;
			}

			continue;
		}

		/** Ignore unrelated conditions */
		filteredConditions.push(iteratedCondition);
	}

	// Check if the given ranges are useful
	for (const { gt, lt } of ranges.values()) {
		if (gt && lt) {
			// `or(gt(foo, 1), lt(foo, 14), eq(bar, 4))` -> `eq(bar, 4)` since the range matches everything :p
			// Only push if the ranges don't collapse, e.g. `or(gt(foo, 15), lte(foo, 10))` is useful since it doesn't match EVERY row, but `or(gt(foo, 10), lte(foo, 15))` is redundant

			const doesNotOverlapWithNonInclusiveRanges =
				!gt.inclusive && !lt.inclusive && comparator(gt.value, lt.value) >= 0;
			const doesNotOverlapWithInclusiveRanges =
				(gt.inclusive || lt.inclusive) && comparator(gt.value, lt.value) > 0;

			if (
				doesNotOverlapWithNonInclusiveRanges ||
				doesNotOverlapWithInclusiveRanges
			)
				filteredConditions.push(gt, lt);
		} else if (gt) {
			// No fully bounded range, so just push em
			filteredConditions.push(gt);
		} else if (lt) {
			// No fully bounded range, so just push em
			filteredConditions.push(lt);
		}
	}

	return filteredConditions;
};

export const normalizeOrCondition = (
	orCondition: OrCondition,
	comparator: StorageAdapter["cmp"],
): QueryCondition | undefined => {
	let normalizedConditions = expandNestedConditions(
		orCondition.conditions,
		comparator,
		"or",
	);

	normalizedConditions = deduplicateRedundantConditions(normalizedConditions);

	normalizedConditions = deduplicatePartiallyBoundedRangeConditions(
		normalizedConditions,
		comparator,
		"or",
	);

	normalizedConditions = removeUselessPartiallyBoundedRangeConditions(
		normalizedConditions,
		comparator,
	);

	const numberOfConditions = normalizedConditions.length;

	if (numberOfConditions > 1) return new OrCondition(normalizedConditions);

	if (numberOfConditions === 1) return normalizedConditions[0];
};
