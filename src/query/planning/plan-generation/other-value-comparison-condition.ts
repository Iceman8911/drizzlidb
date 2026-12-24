import { getTableFromColumnLike } from "@/column/base";
import type { OtherValueComparisonCondition } from "@/query/conditions/where";
import { getIdealIndexForScanOnlyCondition } from "../ideal-index/scan-only-condition";
import { createFullScanPlan } from "./full-scan";
import {
	convertIndexToIndexTarget,
	type DifferenceOfRowsPlan,
	type FullScanPlan,
	type IndexScanPlan,
	type QueryPlanCreator,
} from "./shared";

export const createQueryPlanFromOtherValueComparisonCondition: QueryPlanCreator<
	OtherValueComparisonCondition,
	DifferenceOfRowsPlan | IndexScanPlan | FullScanPlan
> = ({ highRowCost_, query_, orderBy_ }) => {
	const idealIndex = getIdealIndexForScanOnlyCondition(query_, orderBy_);

	if (!idealIndex)
		return createFullScanPlan({
			highRowCost_,
			orderBy_,
			query_,
		});

	const { index_, sort_ } = idealIndex;
	const target_ = convertIndexToIndexTarget(index_);

	switch (query_.type) {
		// like() can be reduced to regex filtering on the index
		case "like":
			return {
				residual_: [query_],
				sort_,
				target_,
				type_: "index-scan",
			};
		case "isNull": {
			// Since `null` is not indexed, the ENTIRE index matches not(isNull())
			if (query_.negated) return { sort_, target_, type_: "index-scan" };
			// Since `null` is not indexed, everything OUTSIDE the index matches isNull()
			else
				return {
					// The table's keys
					minuend_: {
						dir_: "next",
						target_: convertIndexToIndexTarget(
							getTableFromColumnLike(query_.columnLike_).pk,
						),
						type_: "index-scan",
					},
					sort_,
					// The index's keys
					subtrahend_: {
						dir_: "next",
						target_,
						type_: "index-scan",
					},
					type_: "diff-of-rows",
				};
		}
		case "custom":
			return {
				residual_: [query_],
				sort_,
				target_,
				type_: "index-scan",
			};
	}
};
