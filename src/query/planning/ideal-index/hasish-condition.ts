import type { StorageKeyRange } from "@/adapter/base";
import type { HasishCondition } from "@/query/conditions/where";
import {
	IdxBuilderTypeEnum,
	type MultiEntryIdxBuilderResult,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
	isColumnLikeNullable,
} from "@/table/index-util";
import { getSortingCriteriaFromIndex } from "../sorting";
import type { IdealIndexForScanOnly } from "./scan-only-condition";
import {
	type CompareIdealIndexesForColumnLike,
	compareIdealIndexesForValueComparison,
	type GetIdealIndexForValueComparison,
	type IdealIndexBase,
	type IdealIndexQueryStrategy,
} from "./shared";

interface IdealIndexForHasishQuery
	extends IdealIndexBase<MultiEntryIdxBuilderResult>,
		IdealIndexQueryStrategy {
	mode_: "query";

	range_: StorageKeyRange;
}

type IdealIndexForHasish = IdealIndexForHasishQuery | IdealIndexForScanOnly;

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
	IdealIndexForHasish
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	const isChallengerQuery = challenger.mode_ === "query";
	const isExistingQuery = existing.mode_ === "query";

	// An index scan mostly always beats any diff nonsense
	if (isChallengerQuery && !isExistingQuery && challenger.strategy_ === "diff")
		return existing;
	if (!isChallengerQuery && isExistingQuery && existing.strategy_ === "diff")
		return challenger;

	// Scans are usually worse than lookups
	if (challenger.mode_ !== existing.mode_)
		return isChallengerQuery ? challenger : existing;

	if (
		isChallengerQuery &&
		isExistingQuery &&
		challenger.index_.isUnique &&
		!existing.index_.isUnique
	)
		return challenger;

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger,
		existing,
		sortingConditions,
	);

	return challenger === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForHasishCondition: GetIdealIndexForValueComparison<
	HasishCondition,
	IdealIndexForHasish
> = (condition, sortingConditions) => {
	const { columnLike_: conditionColumnLike } = condition;

	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForHasish | undefined;

	const queryRanges = getQueryKeysForHasish(condition);

	for (const relevantIndex of relevantIndexes) {
		const sortCriteria = getSortingCriteriaFromIndex(
			sortingConditions,
			relevantIndex,
		);

		let candidateIdealIndex: IdealIndexForHasish;

		if (relevantIndex.type === IdxBuilderTypeEnum.MultiEntry) {
			// For nullable column-likes, a multi-entry index cannot be used with has* since not even a difference of rows, between the entire index and positive-form of the condition, because multientry indexes do not create index entries for `null` (which should be excluded) AND `[]` (an empty array, which SHOULD be included) so they cannot be differentiated without much more work. As such a full scan is the only correct plan
			if (isColumnLikeNullable(conditionColumnLike) && condition.negated)
				continue;

			candidateIdealIndex = {
				index_: relevantIndex,
				mode_: "query",
				range_: queryRanges,
				sort_: sortCriteria,
				strategy_: condition.negated ? "diff" : "lookup",
			};
		} else {
			if (
				isAnyOtherColumnLikeInIndexNullable(
					relevantIndex.columnLikes,
					conditionColumnLike,
				)
			)
				continue;

			candidateIdealIndex = {
				index_: relevantIndex,
				mode_: "scan",
				sort_: sortCriteria,
			};
		}

		idealIndex = compareIdealIndexesForHasish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};
