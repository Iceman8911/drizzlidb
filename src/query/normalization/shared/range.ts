import { compareSortableValues } from "@/adapter/shared";
import type { ColumnLikeId } from "@/column/base";
import {
	AndCondition,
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

	for (const nestedCondition of condition.conditions_.values()) {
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
): AndCondition;
export function deduplicatePartiallyBoundedRangeConditions(
	condition: OrCondition,
): OrCondition;
export function deduplicatePartiallyBoundedRangeConditions(
	logicalComparisonCondition: LogicalComparisonCondition,
): LogicalComparisonCondition {
	const dedupedGtConditions = new Map<
		ColumnLikeId,
		readonly [GreaterThanCondition]
	>();
	const dedupedLtConditions = new Map<
		ColumnLikeId,
		readonly [LessThanCondition]
	>();

	const {
		nonValueConditions_,
		type: type_,
		valueConditions_,
	} = logicalComparisonCondition;

	for (const [affectedColumnLikeId, gtConditions] of valueConditions_.gt) {
		let deduped: GreaterThanCondition | undefined;

		for (const gtCondition of gtConditions) {
			if (!deduped) {
				deduped = gtCondition;
				continue;
			}

			const comparison = compareSortableValues(
				gtCondition.value_,
				deduped.value_,
			);

			if (type_ === "and") {
				// Pick the narrower range `and(gt(foo, 3), gte(foo, 5))` -> `gte(foo, 5)`
				if (
					// `gt(foo, 5)` is narrower than `gt(foo, 3)`
					comparison === 1 ||
					// `gt(foo, 5)` is narrower than `gte(foo, 5)`
					(comparison === 0 && !gtCondition.inclusive_)
				) {
					deduped = gtCondition;
				}
			} else {
				// Pick the wider range `or(gt(foo, 3), gte(foo, 5))` -> `gt(foo, 3)`
				if (
					// `gt(foo, 3)` is wider than `gt(foo, 5)`
					comparison === -1 ||
					// `gte(foo, 5)` is wider than `gt(foo, 5)`
					(comparison === 0 && gtCondition.inclusive_)
				) {
					deduped = gtCondition;
				}
			}
		}

		if (deduped) dedupedGtConditions.set(affectedColumnLikeId, [deduped]);
	}

	for (const [affectedColumnLikeId, ltConditions] of valueConditions_.lt) {
		let deduped: LessThanCondition | undefined;

		for (const ltCondition of ltConditions) {
			if (!deduped) {
				deduped = ltCondition;
				continue;
			}

			const comparison = compareSortableValues(
				ltCondition.value_,
				deduped.value_,
			);

			if (type_ === "and") {
				// Pick the narrower range `and(lt(foo, 3), lte(foo, 5))` -> `lt(foo, 3)`
				if (
					// `lt(foo, 3)` is narrower than `lt(foo, 5)`
					comparison === -1 ||
					// `lt(foo, 5)` is narrower than `lte(foo, 5)`
					(comparison === 0 && !ltCondition.inclusive_)
				) {
					deduped = ltCondition;
				}
			} else {
				// Pick the wider range `or(lt(foo, 3), lte(foo, 5))` -> `lte(foo, 5)`
				if (
					// `lt(foo, 5)` is wider than `lt(foo, 3)`
					comparison === 1 ||
					// `lte(foo, 5)` is wider than `lt(foo, 5)`
					(comparison === 0 && ltCondition.inclusive_)
				) {
					deduped = ltCondition;
				}
			}
		}

		if (deduped) dedupedLtConditions.set(affectedColumnLikeId, [deduped]);
	}

	const newValueConditions = {
		...valueConditions_,
		gt: dedupedGtConditions,
		lt: dedupedLtConditions,
	};

	return type_ === "and"
		? AndCondition.from(newValueConditions, nonValueConditions_)
		: OrCondition.from(newValueConditions, nonValueConditions_);
}
