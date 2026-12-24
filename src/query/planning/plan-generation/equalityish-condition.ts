import { isValidAdapterKey } from "@/adapter/shared";
import type { EqualityishCondition } from "@/query/conditions/where";
import { getIdealIndexForEqualityishCondition } from "../ideal-index/equalityish-condition";
import { createFullScanPlan } from "./full-scan";
import {
	convertIndexToIndexTarget,
	type DifferenceOfRowsPlan,
	type FullScanPlan,
	getSubPlanIndexSortOrder,
	type IndexScanPlan,
	isUniqueIndexTarget,
	type PointLookupPlan,
	type PrefixLookupPlan,
	type QueryPlanCreator,
	type RangeLookupPlan,
	type UnionOfRowsPlan,
} from "./shared";

export const createQueryPlanFromEqualityishCondition: QueryPlanCreator<
	EqualityishCondition,
	| PointLookupPlan
	| PrefixLookupPlan
	| DifferenceOfRowsPlan
	| RangeLookupPlan
	| UnionOfRowsPlan
	| IndexScanPlan
	| FullScanPlan
> = ({ forceScan_, highRowCost_, query_, orderBy_ }) => {
	const idealIndex = getIdealIndexForEqualityishCondition(query_, orderBy_);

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

	const { ranges_ } = idealIndex;

	if (ranges_.length > 1)
		return {
			dedupe_: false,
			keysFirst_: highRowCost_,
			plans_: ranges_.map((keyOrRange) =>
				isValidAdapterKey(keyOrRange)
					? isUniqueIndexTarget(target_)
						? {
								dir_: getSubPlanIndexSortOrder(sort_),
								key_: keyOrRange,
								target_,
								type_: "point-lookup",
							}
						: {
								dir_: getSubPlanIndexSortOrder(sort_),
								key_: keyOrRange,
								target_,
								type_: "prefix-lookup",
							}
					: {
							dir_: getSubPlanIndexSortOrder(sort_),
							range_: {
								gt: { key: keyOrRange.gt, open: false },
								lt: { key: keyOrRange.lt, open: false },
							},
							target_,
							type_: "range-query",
						},
			),
			sort_,
			type_: "union-of-rows",
		};

	const [keyOrRange] = ranges_;

	if (isValidAdapterKey(keyOrRange))
		return isUniqueIndexTarget(target_)
			? {
					key_: keyOrRange,
					sort_,
					target_,
					type_: "point-lookup",
				}
			: {
					key_: keyOrRange,
					sort_,
					target_,
					type_: "prefix-lookup",
				};

	return {
		range_: {
			gt: { key: keyOrRange.gt, open: false },
			lt: { key: keyOrRange.lt, open: false },
		},
		sort_,
		target_,
		type_: "range-query",
	};
};
