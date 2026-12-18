import type { AdapterValidKey } from "@/adapter/shared";
import { areColumnLikesEqual } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { EqualityishCondition } from "@/query/conditions/where";
import type { AtLeastOne } from "@/shared/types/util";
import { assertAtLeastOne } from "@/shared/util";
import {
	IdxBuilderTypeEnum,
	type NonMultiEntryIndex,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
} from "@/table/index-util";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "../constants";
import { getSortingCriteriaFromIndex } from "../sorting";
import type { IdealIndexForScanOnly } from "./scan-only-condition";
import {
	type CompareIdealIndexesForColumnLike,
	compareIdealIndexesForValueComparison,
	type EnumeratedKeyGroup,
	type GetIdealIndexForValueComparison,
	getDomainOfAdapterKeysFromColumnLike,
	type IdealIndexBase,
	MAX_ENUMERATED_COMPOSITE_KEYS,
} from "./shared";

// The entire point of this is for cases around resolving queries for equality conditions on composite indexes where the condition's columnlike is not the rightmost in said index (e.g `eq(bar, 6)` on `[foo, bar, baz]`). As such, said query must become a range, and required trailing values substituted with `MIN_QUERY_RANGE_KEY` and `MAX_QUERY_RANGE_KEY`
interface EqualityishRange {
	/** inclusive */
	readonly gt: readonly [...AdapterValidKey[], MIN_QUERY_RANGE_KEY];
	/** inclusive */
	readonly lt: readonly [...AdapterValidKey[], MAX_QUERY_RANGE_KEY];
}

interface PositionalKeyCandidates {
	/** Each domain consists of all possible values per column-like that precedes the conditions's column-like in the composite index.  */
	domains_: EnumeratedKeyGroup[];

	/** The actual key to search with (sourced from the condition) */
	focusKeys_: EnumeratedKeyGroup;

	/** If a non-zero number, represents how many trailing column-likes exist after the condition's column-like in the composite index. */
	trailingRanges_: number;
}

interface IdealIndexForEqualityishQuery
	extends IdealIndexBase<NonMultiEntryIndex> {
	mode_: "query";

	/** At least one range that will be used to query against the given index.
	 *
	 * If this has more than a single range, union the results of the queries.
	 *
	 * NOTE: Due to optimizations for composites, we might emit ranges over single keys with the help of the minimum and maximum possible query keys
	 */
	ranges_: AtLeastOne<AdapterValidKey> | AtLeastOne<EqualityishRange>;
}
type IdealIndexForEqualityish =
	| IdealIndexForEqualityishQuery
	| IdealIndexForScanOnly;

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const collectPositionalKeyCandidates = (
	condition: EqualityishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): PositionalKeyCandidates | undefined => {
	const {
		type: conditionType,
		columnLike_: conditionColumnLike,
		queryKey_: conditionQueryKey,
	} = condition;
	const candidates: PositionalKeyCandidates = {
		domains_: [],
		focusKeys_: [],
		trailingRanges_: 0,
	};

	let hasSeenCondition = false,
		enumeratedKeyCount = 1;

	for (const indexColumnLike of indexColumnLikes) {
		if (areColumnLikesEqual(conditionColumnLike, indexColumnLike)) {
			hasSeenCondition = true;
			let keyGroup: EnumeratedKeyGroup;

			if (conditionType === "eq") keyGroup = [conditionQueryKey];
			else {
				keyGroup = conditionQueryKey;
				// inArray requires multiple queries
				enumeratedKeyCount *= conditionQueryKey.length;
			}

			candidates.focusKeys_ = keyGroup;
		} else if (hasSeenCondition) {
			// These are for column-like's after the equalityish condition. They require us to lower down to a range
			candidates.trailingRanges_++;
		} else {
			// These are for column-like's before the equalityish condition
			const domain = getDomainOfAdapterKeysFromColumnLike(indexColumnLike);

			if (!domain.length) return;

			candidates.domains_.push(domain);

			enumeratedKeyCount *= domain.length;
		}

		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;
	}

	return candidates;
};

/**
 * Cartesian combination
 *
 * e.g
 *  - [["foo", "bar"]] -> ["foo", "bar"]
 * 	- [["foo", "bar"], [4]] -> [["foo", 4], ["bar", 4]]
 * 	- [["foo", "bar"], ["a", 6],  [4]] -> [["foo", "a", 4], ["foo", 6, 4], ["bar", "a", 4], ["bar", 6, 4]]
 * 	- [["foo"], ["a", 6],  ['bar', 4], [1]] -> [["foo", "a", 'bar', 1], ["foo", 'a', 4, 1], ["foo", 6, 'bar', 1], ["foo", 6, 4, 1]
 */
const enumerateCompositesFromKeyCandidates = ({
	domains_,
	focusKeys_,
	trailingRanges_,
}: PositionalKeyCandidates):
	| ReadonlyArray<AdapterValidKey>
	| ReadonlyArray<EqualityishRange> => {
	const areThereNoTrailingRanges = !trailingRanges_;

	// No preceding domains nor trailing ranges is our best case
	if (areThereNoTrailingRanges && !domains_.length) return focusKeys_;

	const enumeratedKeys = domains_
		.reduce<EnumeratedKeyGroup[]>(
			(combinedDomains, domain) =>
				combinedDomains.flatMap((partialDomain) =>
					domain.map((member) => [...partialDomain, member]),
				),
			// One empty prefix, so the focus keys are still enumerated when there are no preceding domains
			[[]],
		)
		.flatMap((combinedDomains) =>
			focusKeys_.map((focusKey) => [...combinedDomains, focusKey]),
		);

	if (areThereNoTrailingRanges) return enumeratedKeys;

	const minRangeArr = new Array<MIN_QUERY_RANGE_KEY>(trailingRanges_).fill(
		MIN_QUERY_RANGE_KEY,
	);
	const maxRangeArr = new Array<MAX_QUERY_RANGE_KEY>(trailingRanges_).fill(
		MAX_QUERY_RANGE_KEY,
	);

	// If there's at least one trailing range, we must convert the preceding keys all to ranges
	return enumeratedKeys.map<EqualityishRange>((key) => ({
		gt: [...key, ...minRangeArr] as never,
		lt: [...key, ...maxRangeArr] as never,
	}));
};

const getQueryKeysForEqualityish = (
	condition: EqualityishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): AtLeastOne<AdapterValidKey> | AtLeastOne<EqualityishRange> | undefined => {
	const candidates = collectPositionalKeyCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	// Ignore the dirty casting :p
	return assertAtLeastOne(
		enumerateCompositesFromKeyCandidates(candidates) as never,
	) as AtLeastOne<AdapterValidKey> | AtLeastOne<EqualityishRange>;
};

const compareIdealIndexesForEqualityish: CompareIdealIndexesForColumnLike<
	IdealIndexForEqualityish
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	// More keys means more queries that must be union-ed
	if (
		challenger.mode_ === "query" &&
		existing.mode_ === "query" &&
		challenger.ranges_.length !== existing.ranges_.length
	)
		return challenger.ranges_.length < existing.ranges_.length
			? challenger
			: existing;

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger,
		existing,
		sortingConditions,
	);

	return challenger === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForEqualityishCondition: GetIdealIndexForValueComparison<
	EqualityishCondition,
	IdealIndexForEqualityish
> = (condition, sortingConditions) => {
	const isNegatedInArrayCondition =
		condition.type === "inArray" && condition.negated;
	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForEqualityish | undefined;

	for (const relevantIndex of relevantIndexes) {
		const relevantIndexColumnLikes = relevantIndex.columnLikes;

		if (
			relevantIndex.type === IdxBuilderTypeEnum.MultiEntry ||
			// the index is useless if another column-like besides the one for the condition is nullable
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndexColumnLikes,
				conditionColumnLike,
			)
		)
			continue;

		const queryKeys = isNegatedInArrayCondition
			? // negated inarray must fallback to a scan
				undefined
			: getQueryKeysForEqualityish(condition, relevantIndexColumnLikes);

		const sortingCriteria = getSortingCriteriaFromIndex(
			sortingConditions,
			relevantIndex,
			queryKeys?.length ?? 0,
		);

		const candidateIdealIndex: IdealIndexForEqualityish = queryKeys
			? {
					index_: relevantIndex,
					mode_: "query",
					ranges_: queryKeys,
					sort_: sortingCriteria,
				}
			: { index_: relevantIndex, mode_: "scan", sort_: sortingCriteria };

		idealIndex = compareIdealIndexesForEqualityish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};
