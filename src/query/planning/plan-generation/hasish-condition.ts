import { getTableFromColumnLike } from "@/column/base";
import type { HasishCondition } from "@/query/conditions/where";
import { getIdealIndexForHasishCondition } from "../ideal-index/hasish-condition";
import { createFullScanPlan } from "./full-scan";
import {
	convertIndexToIndexTarget,
	type FullScanPlan,
	type IndexScanPlan,
	type QueryPlanCreator,
	type RangeLookupPlan,
	type UnionOfRowsPlan,
} from "./shared";

export const createQueryPlanFromHasishCondition: QueryPlanCreator<
	HasishCondition,
	RangeLookupPlan | UnionOfRowsPlan | IndexScanPlan | FullScanPlan
> = ({ forceScan_, highRowCost_, query_, orderBy_ }) => {
	const idealIndex = getIdealIndexForHasishCondition(query_, orderBy_);

	if (!idealIndex)
		return createFullScanPlan({
			highRowCost_,
			orderBy_,
			query_,
		});

	const index_ = idealIndex.index_;
	const sort_ = idealIndex.sort_;
	const target_ = convertIndexToIndexTarget(index_);

	if (idealIndex.mode_ === "scan")
		return {
			residual_: [query_],
			sort_,
			target_,
			type_: "index-scan",
		};

	const { range_, strategy_ } = idealIndex;

	// A plain scan of a multiEntry index can't serve negated has* since empty arrays have no index entries, so only positive lookups flatten to a scan
	if (forceScan_ && strategy_ === "lookup")
		return {
			residual_: [query_],
			sort_,
			target_,
			type_: "index-scan",
		};

	if (strategy_ === "diff")
		return {
			dedupe_: true,
			keysFirst_: true,
			// Negated has* is basically rows with no index entry + rows with index entries whose key doesn't match positive has*
			plans_: [
				// rows absent from the index
				{
					minuend_: {
						dir_: "next",
						// Primary key of column-like table
						target_: convertIndexToIndexTarget(
							getTableFromColumnLike(query_.columnLike_).pk,
						),
						type_: "index-scan",
					},
					subtrahend_: {
						dir_: "next",
						target_,
						type_: "index-scan",
					},
					type_: "diff-of-rows",
				},
				// index entries who don't match positive has*
				{
					minuend_: { dir_: "next", target_, type_: "index-scan" },
					subtrahend_: {
						dir_: "next",
						range_,
						target_,
						type_: "range-query",
					},
					type_: "diff-of-rows",
				},
			],
			sort_,
			type_: "union-of-rows",
		};

	return { range_, sort_, target_, type_: "range-query" };
};
