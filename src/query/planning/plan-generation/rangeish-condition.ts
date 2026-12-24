import type { RangeishCondition } from "@/query/conditions/where";
import { getIdealIndexForRangeishCondition } from "../ideal-index/rangeish-condition";
import { createFullScanPlan } from "./full-scan";
import {
	convertIndexToIndexTarget,
	type FullScanPlan,
	getSubPlanIndexSortOrder,
	type IndexScanPlan,
	type QueryPlanCreator,
	type RangeLookupPlan,
	type UnionOfRowsPlan,
} from "./shared";

export const createQueryPlanFromRangeishCondition: QueryPlanCreator<
	RangeishCondition,
	RangeLookupPlan | UnionOfRowsPlan | IndexScanPlan | FullScanPlan
> = ({ forceScan_, highRowCost_, query_, orderBy_ }) => {
	const idealIndex = getIdealIndexForRangeishCondition(query_, orderBy_);

	if (!idealIndex)
		return createFullScanPlan({
			highRowCost_,
			orderBy_,
			query_,
		});

	if (idealIndex.mode_ === "scan" || forceScan_)
		return {
			residual_: [query_],
			sort_: idealIndex.sort_,
			target_: convertIndexToIndexTarget(idealIndex.index_),
			type_: "index-scan",
		};

	const { index_, ranges_, sort_ } = idealIndex;
	const target_ = convertIndexToIndexTarget(index_);

	if (ranges_.length > 1)
		return {
			dedupe_: true,
			keysFirst_: highRowCost_,
			plans_: ranges_.map((range_) => ({
				dir_: getSubPlanIndexSortOrder(sort_),
				range_,
				target_,
				type_: "range-query",
			})),
			sort_,
			type_: "union-of-rows",
		};

	const [range_] = ranges_;

	return { range_, sort_, target_, type_: "range-query" };
};
