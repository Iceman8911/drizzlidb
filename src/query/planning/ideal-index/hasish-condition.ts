import type { StorageKeyRange } from "@/adapter/base";
import type { HasishCondition } from "@/query/conditions/where";
import {
	IdxBuilderTypeEnum,
	type MultiEntryIdxBuilderResult,
} from "@/table/index-builder";
import { getRelevantIndexesForColumnLike } from "@/table/index-util";
import { getSortingCriteriaFromIndex } from "../sorting";
import {
	type CompareIdealIndexesForColumnLike,
	canConditionUseIndexesDirectly,
	type GetIdealIndexForValueComparison,
	type IdealIndexBase,
} from "./shared";

interface IdealIndexForHasishCondition
	extends IdealIndexBase<MultiEntryIdxBuilderResult> {
	mode_: "query";

	range_: StorageKeyRange;
}

const getQueryKeysForHasish = (condition: HasishCondition): StorageKeyRange => {
	switch (condition.type) {
		case "has":
			return { only: condition.queryKey_ };
		case "hasBetween":
			return {
				gt: {
					key: condition.min_.queryKey_,
					open: !condition.min_.inclusive_,
				},
				lt: {
					key: condition.max_.queryKey_,
					open: !condition.max_.inclusive_,
				},
			};

		case "hasGt":
		case "hasLt":
			return {
				[condition.type === "hasGt" ? "gt" : "lt"]: {
					key: condition.queryKey_,
					open: !condition.inclusive_,
				},
			};
	}
};

const compareIdealIndexesForHasish: CompareIdealIndexesForColumnLike<
	IdealIndexForHasishCondition
> = (_refColumnLike, challenger, existing, _sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	if (challenger.index_.isUnique && !existing.index_.isUnique)
		return challenger;

	return existing;
};

export const getIdealIndexForHasishCondition: GetIdealIndexForValueComparison<
	HasishCondition,
	IdealIndexForHasishCondition
> = (condition, sortingConditions) => {
	if (!canConditionUseIndexesDirectly(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;

	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForHasishCondition | undefined;

	const queryRanges = getQueryKeysForHasish(condition);

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type !== IdxBuilderTypeEnum.MultiEntry) continue;

		const candidateIdealIndex: IdealIndexForHasishCondition = {
			index_: relevantIndex,
			mode_: "query",
			range_: queryRanges,
			sort_: getSortingCriteriaFromIndex(sortingConditions, relevantIndex),
		};

		idealIndex = compareIdealIndexesForHasish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};
