import { getTableFromColumnLike } from "@/column/base";
import type { QueryCondition } from "@/query/conditions/where";
import { getSortingCriteriaFromIndex } from "../sorting";
import type { FullScanPlan, QueryPlanCreator } from "./shared";

export const createFullScanPlan: QueryPlanCreator<
	QueryCondition,
	FullScanPlan
> = ({ query_, orderBy_ }) => ({
	query_,
	sort_: orderBy_
		? getSortingCriteriaFromIndex(
				orderBy_,
				getTableFromColumnLike(orderBy_[0].columnLike).pk,
			)
		: "next",
	type_: "full-scan",
});
