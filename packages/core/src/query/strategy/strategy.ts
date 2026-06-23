import type { StorageKeyRange } from "@repo/adapter/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { BaseColumn } from "../../column/base";
import type { QueryCondition } from "../conditions/where";
import { getColumnFromAnyQueryArgColumn } from "../shared/utils";
import { QueryStrategyEnum } from "./constants";

const { FullScan, Index, PrimaryKey } = QueryStrategyEnum;

const getQueryStrategyFromColumn = (column: BaseColumn): QueryStrategyEnum => {
	const idxType = column["~getIdxTypes"]();

	if (idxType?.type === "primary") return PrimaryKey;

	if (idxType) return Index;

	return FullScan;
};

/** Only useful if the query strategy is not a full scan */
export const getKeyRangeFromQueryCondition = (
	condition: QueryCondition,
): StorageKeyRange | null => {
	switch (condition.type) {
		case "eq":
		case "gt":
		case "gte":
		case "lt":
		case "lte": {
			const { columnLike, type, value } = condition;

			if (!isValueDirectlyIndexableInAdapter(value)) return null;

			return { only: value };
		}
		case "inArray":
		case "isNull":
		case "and":
		case "or":
		case "not": {
			break;
		}

		default:
			throw DrizzlidbError.fromNever(condition);
	}
};

export const evaluateQueryConditionOnTableRow = (
	condition: QueryCondition,
): boolean => {
	// TODO: implement row-level condition evaluation
	return false;
};
