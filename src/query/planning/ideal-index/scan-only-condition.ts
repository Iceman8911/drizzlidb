import type {
	EqualityishCondition,
	HasishCondition,
	RangeishCondition,
	ValueComparisonCondition,
} from "@/query/conditions/where";
import {
	IdxBuilderTypeEnum,
	type NonMultiEntryIndex,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
	isColumnLikeNullable,
} from "@/table/index-util";
import { getSortingCriteriaFromIndex } from "../sorting";
import {
	type CompareIdealIndexesForColumnLike,
	compareIdealIndexesForValueComparison,
	type GetIdealIndexForValueComparison,
	type IdealIndexBase,
} from "./shared";

/** Can't directly be converted to a single / few set of ranges likely because the index is insufficient so a scan on the given index must be done and it's results filtered based of relevant codnition */
export interface IdealIndexForScanOnly
	extends IdealIndexBase<NonMultiEntryIndex> {
	// filter_: QueryCondition;

	mode_: "scan";
}

const compareIdealIndexesForScanOnly: CompareIdealIndexesForColumnLike<
	IdealIndexForScanOnly
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger,
		existing,
		sortingConditions,
	);

	return challenger === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForScanOnlyCondition: GetIdealIndexForValueComparison<
	Exclude<
		ValueComparisonCondition,
		EqualityishCondition | RangeishCondition | HasishCondition
	>,
	IdealIndexForScanOnly
> = (condition, sortingConditions) => {
	// `null` isn't included in indexes, and since `custom()` conditions evaluate opaque callbacks, we much be conservative and fall back to full-scans on a nullable column-like
	if (
		condition.type === "custom" &&
		isColumnLikeNullable(condition.columnLike_)
	)
		return;

	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForScanOnly | undefined;

	for (const relevantIndex of relevantIndexes) {
		if (
			relevantIndex.type === IdxBuilderTypeEnum.MultiEntry ||
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndex.columnLikes,
				conditionColumnLike,
			)
		)
			continue;

		idealIndex = compareIdealIndexesForScanOnly(
			conditionColumnLike,
			{
				index_: relevantIndex,
				mode_: "scan",
				sort_: getSortingCriteriaFromIndex(sortingConditions, relevantIndex),
			},
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};
