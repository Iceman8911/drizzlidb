import type { QueryCondition } from "@/query/conditions/where";
import { createInternalError } from "@/shared/error";
import { createQueryPlanFromAndCondition } from "./and-condition";
import { createQueryPlanFromEqualityishCondition } from "./equalityish-condition";
import { createQueryPlanFromHasishCondition } from "./hasish-condition";
import { createQueryPlanFromOrCondition } from "./or-condition";
import { createQueryPlanFromOtherValueComparisonCondition } from "./other-value-comparison-condition";
import { createQueryPlanFromRangeishCondition } from "./rangeish-condition";
import type { QueryPlan, QueryPlanCreator } from "./shared";

export const createQueryPlan: QueryPlanCreator<QueryCondition, QueryPlan> = ({
	query_,
	...rest
}) => {
	switch (query_.type) {
		case "eq":
		case "inArray":
			return createQueryPlanFromEqualityishCondition({ query_, ...rest });
		case "gt":
		case "lt":
		case "range":
			return createQueryPlanFromRangeishCondition({ query_, ...rest });
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
			return createQueryPlanFromHasishCondition({ query_, ...rest });
		case "like":
		case "isNull":
		case "custom":
			return createQueryPlanFromOtherValueComparisonCondition({
				query_,
				...rest,
			});
		case "and":
			return createQueryPlanFromAndCondition({ query_, ...rest });
		case "or":
			return createQueryPlanFromOrCondition({ query_, ...rest });
		case "not":
			throw createInternalError("`not` should be normalised away");
	}
};
