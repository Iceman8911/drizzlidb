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
} from "@/table/index-util";
import { getSortingCriteriaFromIndex } from "../sorting";
import {
	type CompareIdealIndexesForColumnLike,
	canConditionMatchNullRowsAndForceFullScan,
	compareIdealIndexesForValueComparison,
	type GetIdealIndexForValueComparison,
	type IdealIndexBase,
} from "./shared";

/** Can't directly be converted to a single / few set of ranges likely because the index is insufficient */
export interface IdealIndexForScanOnly
	extends IdealIndexBase<NonMultiEntryIndex> {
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
	if (!canConditionMatchNullRowsAndForceFullScan(condition)) return;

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
