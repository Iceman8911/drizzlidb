import type { StorageKeyRange } from "@/adapter/base";
import type { HasishCondition } from "@/query/conditions/where";
import {
	IdxBuilderTypeEnum,
	type MultiEntryIdxBuilderResult,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isColumnLikeNullable,
} from "@/table/index-util";
import { getSortingCriteriaFromIndex } from "../sorting";
import type {
	CompareIdealIndexesForColumnLike,
	GetIdealIndexForValueComparison,
	IdealIndexBase,
	IdealIndexQueryStrategy,
} from "./shared";

interface IdealIndexForHasishQuery
	extends IdealIndexBase<MultiEntryIdxBuilderResult>,
		IdealIndexQueryStrategy {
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
	IdealIndexForHasishQuery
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
	IdealIndexForHasishQuery
> = (condition, sortingConditions) => {
	const { columnLike_: conditionColumnLike } = condition;

	// For nullable column-likes, an index cannot be used with has* since not even a difference of rows, between the entire index and positive-form of the condition, because multientry indexes do not create index entries for `null` (which should be excluded) AND `[]` (an empty array, which SHOULD be included) so they cannot be differentiated without much more work. As such a full scan is the only correct plan
	if (isColumnLikeNullable(conditionColumnLike) && condition.negated) return;

	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForHasishQuery | undefined;

	const queryRanges = getQueryKeysForHasish(condition);

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type !== IdxBuilderTypeEnum.MultiEntry) continue;

		const candidateIdealIndex: IdealIndexForHasishQuery = {
			index_: relevantIndex,
			mode_: "query",
			range_: queryRanges,
			sort_: getSortingCriteriaFromIndex(sortingConditions, relevantIndex),
			strategy_: condition.negated ? "diff" : "lookup",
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
