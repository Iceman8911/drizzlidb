import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { BaseColumn } from "../../column/base";
import { getColumnFromAnyQueryArgColumn } from "../shared/utils";
import type { QueryCondition } from "../conditions/where";
import { QueryStrategyEnum } from "./constants";
import type { StorageKeyRange } from "@repo/adapter/base";

const { FullScan, Index, PrimaryKey } = QueryStrategyEnum;

const getQueryStrategyFromColumn = (column: BaseColumn): QueryStrategyEnum => {
	const idxType = column.getIdxType();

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
