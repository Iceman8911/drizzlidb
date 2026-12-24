import { isValidAdapterKey } from "@/adapter/shared";
import { DrizzlidbError } from "@/error";
import type { AndCondition, QueryCondition } from "@/query/conditions/where";
import { getIdealIndexForAndCondition } from "../ideal-index/and-condition";
import { getIdealIndexForEqualityishCondition } from "../ideal-index/equalityish-condition";
import { getIdealIndexForHasishCondition } from "../ideal-index/hasish-condition";
import { getIdealIndexForRangeishCondition } from "../ideal-index/rangeish-condition";
import { canSortingCriteriaBeDelegatedToIndexOrdering } from "../sorting";
import { createFullScanPlan } from "./full-scan";
import {
	convertIndexToIndexTarget,
	type FullScanPlan,
	getSubPlanIndexSortOrder,
	type IndexScanPlan,
	type IntersectionOfRowsPlan,
	type QueryPlanCreator,
	type QuerySubPlans,
	type RangeLookupPlan,
	type UnionOfRowsPlan,
} from "./shared";

/** Builds index-probe (ranges that don't need filtering) sub-plans for residual AND conditions, each planned as a standalone query without forcing its ordering.
 *
 * Conditions that cannot be probed (negated, like/isNull/custom, nested logicals, or those with no usable index) are returned unmatched for in-memory residual filtering. */
const collectResidualProbeSubPlans = (
	conditions: ReadonlyArray<QueryCondition>,
): { probes_: QuerySubPlans; unmatched_: QueryCondition[] } => {
	const probes_: [...QuerySubPlans] = [];
	const unmatched_: QueryCondition[] = [];

	for (const condition of conditions) {
		const probesCountBefore = probes_.length;

		switch (condition.type) {
			case "eq":
			case "inArray": {
				if (condition.type === "inArray" && condition.negated) break;

				const idealIndex = getIdealIndexForEqualityishCondition(condition);

				if (idealIndex?.mode_ !== "query") break;

				const target_ = convertIndexToIndexTarget(idealIndex.index_);

				for (const range_ of idealIndex.ranges_)
					probes_.push({
						dir_: "next",
						range_: isValidAdapterKey(range_)
							? { only: range_ }
							: {
									gt: { key: range_.gt, open: false },
									lt: { key: range_.lt, open: false },
								},
						target_,
						type_: "range-query",
					});

				break;
			}
			case "gt":
			case "lt":
			case "range": {
				const idealIndex = getIdealIndexForRangeishCondition(condition);

				if (idealIndex?.mode_ !== "query") break;

				const target_ = convertIndexToIndexTarget(idealIndex.index_);

				for (const range_ of idealIndex.ranges_)
					probes_.push({ dir_: "next", range_, target_, type_: "range-query" });

				break;
			}
			case "has":
			case "hasBetween":
			case "hasGt":
			case "hasLt": {
				if (condition.negated) break;

				const idealIndex = getIdealIndexForHasishCondition(condition);

				if (idealIndex?.mode_ !== "query" || idealIndex.strategy_ !== "lookup")
					break;

				probes_.push({
					dir_: "next",
					range_: idealIndex.range_,
					target_: convertIndexToIndexTarget(idealIndex.index_),
					type_: "range-query",
				});

				break;
			}
			case "and":
			case "or":
			case "like":
			case "isNull":
			case "custom":
			case "not":
				break;
			default:
				throw DrizzlidbError.fromNever(condition);
		}

		// Anything that didn't produce a probe must stay as an in-memory filter
		if (probes_.length === probesCountBefore) unmatched_.push(condition);
	}

	return { probes_, unmatched_ };
};

export const createQueryPlanFromAndCondition: QueryPlanCreator<
	AndCondition,
	| RangeLookupPlan
	| IndexScanPlan
	| IntersectionOfRowsPlan
	| UnionOfRowsPlan
	| FullScanPlan
> = ({ forceScan_, highRowCost_, query_, orderBy_ }) => {
	const idealIndex = getIdealIndexForAndCondition(query_, orderBy_);

	if (!idealIndex)
		return createFullScanPlan({
			highRowCost_,
			orderBy_,
			query_,
		});

	const target_ = convertIndexToIndexTarget(idealIndex.index_);
	const sort_ = idealIndex.sort_;

	if (idealIndex.mode_ === "scan" || forceScan_)
		return {
			residual_: [query_],
			sort_,
			target_,
			type_: "index-scan",
		};

	const { filter_, ranges_ } = idealIndex;

	// Intersecting across index targets loses index ordering, so never trade away a sort that the single-index plan satisfies for free
	const isOrderingFree =
		!!orderBy_ && canSortingCriteriaBeDelegatedToIndexOrdering(sort_);

	if (highRowCost_ && !isOrderingFree) {
		const { probes_: residualProbes, unmatched_ } =
			collectResidualProbeSubPlans(filter_);

		if (residualProbes.length > 0)
			return {
				plans_: [
					// The ranges from the index are still needed, cus we only just extracted useful probes from the filter
					{
						dedupe_: false,
						// Intersection works off keys, so for efficiency, we only need the keys from this plan
						keysFirst_: true,
						plans_: ranges_.map((range_) => ({
							dir_: "next",
							range_,
							target_,
							type_: "range-query",
						})),
						type_: "union-of-rows",
					},
					...residualProbes,
				],
				residual_: unmatched_,
				sort_,
				type_: "intersection-of-rows",
			};
	}

	if (ranges_.length > 1)
		return {
			dedupe_: false,
			keysFirst_: highRowCost_,
			plans_: ranges_.map((range_) => ({
				dir_: getSubPlanIndexSortOrder(sort_),
				range_,
				target_,
				type_: "range-query",
			})),
			residual_: filter_,
			sort_,
			type_: "union-of-rows",
		};

	const [range_] = ranges_;

	return {
		range_,
		residual_: filter_,
		sort_,
		target_,
		type_: "range-query",
	};
};
