import type { StorageAdapter } from "@repo/adapter/base";
import type { AdapterKeyComparator } from "@repo/adapter/shared";
import {
	AndCondition,
	type ColumnLikeId,
	type GreaterThanCondition,
	type LessThanCondition,
	OrCondition,
	type QueryCondition,
} from "../../conditions/where";

type LogicalComparisonCondition = AndCondition | OrCondition;

const flattenConditions = (
	condition: LogicalComparisonCondition,
): QueryCondition[] => {
	const expandedConditions: QueryCondition[] = [];

	for (const nestedCondition of condition.conditions.values()) {
		// Only unnest nested `and` within a parent `and` / nested `or` within a parent `or` but don;t mix em
		if (
			(nestedCondition.type === "and" && condition.type === "and") ||
			(nestedCondition.type === "or" && condition.type === "or")
		) {
			expandedConditions.push(...flattenConditions(nestedCondition));
		} else {
			// Non-logical comparisons can't be nested so push them directly
			expandedConditions.push(nestedCondition);
		}
	}

	return expandedConditions;
};

export function expandNestedConditions(condition: AndCondition): AndCondition;
export function expandNestedConditions(condition: OrCondition): OrCondition;
export function expandNestedConditions(
	condition: LogicalComparisonCondition,
): LogicalComparisonCondition {
	const flattened = flattenConditions(condition);

	return condition.type === "and"
		? new AndCondition(flattened)
		: new OrCondition(flattened);
}

export function deduplicatePartiallyBoundedRangeConditions(
	condition: AndCondition,
	comparator: AdapterKeyComparator,
): AndCondition;
export function deduplicatePartiallyBoundedRangeConditions(
	condition: OrCondition,
	comparator: AdapterKeyComparator,
): OrCondition;
export function deduplicatePartiallyBoundedRangeConditions(
	logicalComparisonCondition: LogicalComparisonCondition,
	comparator: AdapterKeyComparator,
): LogicalComparisonCondition {
	const dedupedGtConditions = new Map<
		ColumnLikeId,
		readonly [GreaterThanCondition]
	>();
	const dedupedLtConditions = new Map<
		ColumnLikeId,
		readonly [LessThanCondition]
	>();

	const { nonValueConditions, type, valueConditions } =
		logicalComparisonCondition;

	for (const [affectedColumnLikeId, gtConditions] of valueConditions.gt) {
		let deduped: GreaterThanCondition | undefined;

		for (const gtCondition of gtConditions) {
			if (!deduped) {
				deduped = gtCondition;
				continue;
			}

			const comparison = comparator(gtCondition.value, deduped.value);

			if (type === "and") {
				// Pick the narrower range `and(gt(foo, 3), gte(foo, 5))` -> `gte(foo, 5)`
				if (
					// `gt(foo, 5)` is narrower than `gt(foo, 3)`
					comparison === 1 ||
					// `gt(foo, 5)` is narrower than `gte(foo, 5)`
					(comparison === 0 && !gtCondition.inclusive)
				) {
					deduped = gtCondition;
				}
			} else {
				// Pick the wider range `or(gt(foo, 3), gte(foo, 5))` -> `gt(foo, 3)`
				if (
					// `gt(foo, 3)` is wider than `gt(foo, 5)`
					comparison === -1 ||
					// `gte(foo, 5)` is wider than `gt(foo, 5)`
					(comparison === 0 && gtCondition.inclusive)
				) {
					deduped = gtCondition;
				}
			}
		}

		if (deduped) dedupedGtConditions.set(affectedColumnLikeId, [deduped]);
	}

	for (const [affectedColumnLikeId, ltConditions] of valueConditions.lt) {
		let deduped: LessThanCondition | undefined;

		for (const ltCondition of ltConditions) {
			if (!deduped) {
				deduped = ltCondition;
				continue;
			}

			const comparison = comparator(ltCondition.value, deduped.value);

			if (type === "and") {
				// Pick the narrower range `and(lt(foo, 3), lte(foo, 5))` -> `lt(foo, 3)`
				if (
					// `lt(foo, 3)` is narrower than `lt(foo, 5)`
					comparison === -1 ||
					// `lt(foo, 5)` is narrower than `lte(foo, 5)`
					(comparison === 0 && !ltCondition.inclusive)
				) {
					deduped = ltCondition;
				}
			} else {
				// Pick the wider range `or(lt(foo, 3), lte(foo, 5))` -> `lte(foo, 5)`
				if (
					// `lt(foo, 5)` is wider than `lt(foo, 3)`
					comparison === 1 ||
					// `lte(foo, 5)` is wider than `lt(foo, 5)`
					(comparison === 0 && ltCondition.inclusive)
				) {
					deduped = ltCondition;
				}
			}
		}

		if (deduped) dedupedLtConditions.set(affectedColumnLikeId, [deduped]);
	}

	const newValueConditions = {
		...valueConditions,
		gt: dedupedGtConditions,
		lt: dedupedLtConditions,
	};

	return type === "and"
		? AndCondition.from(newValueConditions, nonValueConditions)
		: OrCondition.from(newValueConditions, nonValueConditions);
}
