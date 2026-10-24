import type { StorageKeyRange } from "@/adapter/base";
import { type AdapterValidKey, isValidAdapterKey } from "@/adapter/shared";
import {
	areColumnLikesEqual,
	Column,
	getColumnFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import { createInternalError } from "@/shared/error";
import type { AtLeastOne } from "@/shared/types/util";
import { assertAtLeastOne, getValueTypeName } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
	type MultiEntryIdxBuilderResult,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
	isColumnLikeInIndex,
	isColumnLikeLeftmostInIndex,
} from "@/table/index-util";
import type { AtLeastOneOrderByCondition } from "../conditions/order-by";
import type {
	AndCondition,
	CustomCondition,
	EqualityishCondition,
	HasishCondition,
	QueryCondition,
	RangeishCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "./constants";
import {
	canSortingCriteriaBeDelegatedToIndexOrdering,
	getSortingCriteriaFromIndex,
	type SortingCriteria,
} from "./sorting";

// TODO: consider making ideal index comparisons use scores

const { MultiEntry } = IdxBuilderTypeEnum;

/** If the number of catersian combinations exceeds this amount (the max amount of allowed queries), then we give up and fallback to a scan */
const MAX_ENUMERATED_COMPOSITE_KEYS = 50;

const canConditionUseIndexesDirectly = (condition: QueryCondition): boolean => {
	switch (condition.type) {
		case "eq":
		case "gt":
		case "lt":
		case "range":
		case "like":
		// We can do smth special for isNull
		case "isNull":
			return true;

		case "inArray":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
			return !condition.negated;

		case "custom":
		case "and":
		case "or":
		case "not":
			return false;
	}
};

const isCustomCondition = (
	condition: QueryCondition,
): condition is CustomCondition => condition.type === "custom";

const getKeyDomainFromColumnLike = (
	columnLike: ColumnLike,
): ReadonlyArray<AdapterValidKey> => {
	// Non-columns aren't supported to have domains atm
	if (!(columnLike instanceof Column)) return [];

	const domain: AdapterValidKey[] = [];

	for (const domainMember of columnLike["~cfg"]?.enum ?? []) {
		// Gotta ensure all necessary conversions are applied
		const preparedDomainMember = columnLike["~onInsert"](domainMember);

		if (!isValidAdapterKey(preparedDomainMember))
			throw createInternalError(
				`'${preparedDomainMember}' of type '${getValueTypeName(preparedDomainMember)}' is not a valid adapter key`,
			);

		domain.push(preparedDomainMember);
	}

	return domain;
};

/** A group of related adapter keys.
 *
 * DO NOT USE THIS AS IF IT WERE A COMBINED NORMAL KEY
 */
type KeyGroup = ReadonlyArray<AdapterValidKey>;

// The best index for any given query condition is one that returns the results with the least (minimal/no filtering, direct querying, etc)
interface IdealIndexBase<TIndex extends AnyIdxBuilderResult> {
	/** The index to execute queries / scans on */
	index_: TIndex;

	/** If present, a sorting order must be used.
	 *
	 * If an array of order-by conditions, sorting cannot be delegated to index order and must be carried out in-memory.
	 */
	sort_: SortingCriteria;
}

type NonMultiEntryIdx = Exclude<
	AnyIdxBuilderResult,
	MultiEntryIdxBuilderResult
>;

/** Can't directly be converted to a single / few set of ranges likely because the index is insufficient */
interface IdealIndexForScanOnly extends IdealIndexBase<NonMultiEntryIdx> {
	mode_: "scan";
}

type CompareIdealIndexes<TIdealIndex, TUndefined = undefined> = (
	refColumnLike: ColumnLike,
	challenger: TIdealIndex | TUndefined,
	existing: TIdealIndex | TUndefined,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | TUndefined;

type GetIdealIndexForValueComparison<
	TCondition extends QueryCondition,
	TIdealIndex,
> = (
	condition: TCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | undefined;

// const compareIdealIndexesBySorting = <
// 	TIdealIndex extends IdealIndexBase<AnyIdxBuilderResult>,
// >(
// 	challenger: TIdealIndex,
// 	existing: TIdealIndex,
// 	sortingConditions?: AtLeastOneOrderByCondition,
// ): TIdealIndex | undefined => {
// 	if (!sortingConditions) return;

// 	const doesChallengerSatisfySorting =
// 		canSortingCriteriaBeDelegatedToIndexOrdering(challenger.sort_);
// 	const doesExistingSatisfySorting =
// 		canSortingCriteriaBeDelegatedToIndexOrdering(existing.sort_);

// 	if (doesChallengerSatisfySorting !== doesExistingSatisfySorting)
// 		return doesChallengerSatisfySorting ? challenger : existing;
// };

type CompositeStatus = false | "leftmost" | "nonLeftmost";

/** With a given reference column-like, it determines whether the index is composite, and if so, whether said reference column-like is leftmost or not
 *
 * @returns `false` if the index is not composite, `leftmost` if the index is composite and the reference column-like is leftmost, `nonLeftmost` if the index is composite but the reference column-like is not leftmost
 * @throws {DrizzlidbError} if the reference column-like is not part of the index
 */
const getCompositeStatusOfIndex = (
	{ columnLikes }: AnyIdxBuilderResult,
	referenceColumnLike: ColumnLike,
): CompositeStatus => {
	if (columnLikes.length === 1) return false;

	for (let i = 0; i < columnLikes.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const columnLike = columnLikes[i]!;

		if (areColumnLikesEqual(referenceColumnLike, columnLike))
			return i === 0 ? "leftmost" : "nonLeftmost";
	}

	// This shouldn't really happen, hence the rather-sloppy error message
	throw createInternalError(`Column-like is not in index`);
};

/**
 * Ranking order
 *
 * - Non-composite key
 * - Composite key with the condition's column-like at leftmost with no other nullable column
 * - Composite key with the condition's column-like at any position and no other nullable column (the index must be scanned and filtered)
 *
 * NOTE: Conventionally unique indexes (primary key or unique secondary key) are prioritized since they allow us to infer some cardinalities
 */
const compareIdealIndexesForValueComparison: CompareIdealIndexes<
	IdealIndexBase<AnyIdxBuilderResult>,
	IdealIndexBase<AnyIdxBuilderResult>
> = (refColumnLike, challenger, existing, sortingConditions) => {
	const { index_: challengerIndex, sort_: challengerSortCriteria } = challenger;
	const { index_: existingIndex, sort_: existingSortCriteria } = existing;

	const challengerCompositeStatus = getCompositeStatusOfIndex(
		challengerIndex,
		refColumnLike,
	);
	const existingCompositeStatus = getCompositeStatusOfIndex(
		existingIndex,
		refColumnLike,
	);

	// A directly-queryable index beats one that must be scanned + filtered
	if (challengerCompositeStatus !== existingCompositeStatus)
		return !challengerCompositeStatus
			? challenger
			: challengerCompositeStatus === "leftmost"
				? !existingCompositeStatus
					? existing
					: challenger
				: existing;

	// Row sets are identical across valid candidates, so preferring one that satisfies the requested sorting trades nothing away for a free sort
	if (sortingConditions) {
		const doesChallengerSatisfySorting =
			canSortingCriteriaBeDelegatedToIndexOrdering(challengerSortCriteria);
		const doesExistingSatisfySorting =
			canSortingCriteriaBeDelegatedToIndexOrdering(existingSortCriteria);

		if (doesChallengerSatisfySorting !== doesExistingSatisfySorting)
			return doesChallengerSatisfySorting ? challenger : existing;
	}

	// We prefer unique indexes (primary key or unique) since they directly allow us to infer some cardinalities
	if (
		challengerIndex.type !== existingIndex.type &&
		challengerIndex.type !== MultiEntry &&
		existingIndex.type !== MultiEntry
	)
		return isIndexConventionallyUnique(challengerIndex) ? challenger : existing;

	return existing;
};

// The entire point of this is for cases around resolving queries for equality conditions on composite indexes where the condition's columnlike is not the rightmost in said index (e.g `eq(bar, 6)` on `[foo, bar, baz]`). As such, said query must become a range, and required trailing values substituted with `MIN_QUERY_RANGE_KEY` and `MAX_QUERY_RANGE_KEY`
interface EqualityishRange {
	/** inclusive */
	readonly gt: readonly [...AdapterValidKey[], MIN_QUERY_RANGE_KEY];
	/** inclusive */
	readonly lt: readonly [...AdapterValidKey[], MAX_QUERY_RANGE_KEY];
}

interface PositionalKeyCandidates {
	/** Each domain consists of all possible values per column-like that precedes the conditions's column-like in the composite index.  */
	domains_: KeyGroup[];

	/** The actual key to search with (sourced from the condition) */
	focusKeys_: KeyGroup;

	/** If a non-zero number, represents how many trailing column-likes exist after the condition's column-like in the composite index. */
	trailingRanges_: number;
}

interface _IdealIndexForEqualityish extends IdealIndexBase<NonMultiEntryIdx> {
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
	| _IdealIndexForEqualityish
	| IdealIndexForScanOnly;

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const _collectPositionalKeyCandidates = (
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
			let terminalKeys: KeyGroup;

			if (conditionType === "eq") terminalKeys = [conditionQueryKey];
			else {
				terminalKeys = conditionQueryKey;
				// inArray requires multiple queries
				enumeratedKeyCount *= conditionQueryKey.length;
			}

			candidates.focusKeys_ = terminalKeys;
		} else if (hasSeenCondition) {
			// These are for column-like's after the equalityish condition. They require us to lower down to a range
			candidates.trailingRanges_++;
		} else {
			// These are for column-like's before the equalityish condition
			const domain = getKeyDomainFromColumnLike(indexColumnLike);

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
const _enumerateCompositesFromKeyCandidates = ({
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
		.reduce<KeyGroup[]>(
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

	const minRangeArr: MIN_QUERY_RANGE_KEY[] = new Array(trailingRanges_).fill(
		MIN_QUERY_RANGE_KEY,
	);
	const maxRangeArr: MAX_QUERY_RANGE_KEY[] = new Array(trailingRanges_).fill(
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
	const candidates = _collectPositionalKeyCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	// Ignore the dirty casting :p
	return assertAtLeastOne(
		_enumerateCompositesFromKeyCandidates(candidates) as never,
	) as AtLeastOne<AdapterValidKey> | AtLeastOne<EqualityishRange>;
};

const compareIdealIndexesForEqualityish: CompareIdealIndexes<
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
	if (!canConditionUseIndexesDirectly(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForEqualityish | undefined;

	for (const relevantIndex of relevantIndexes) {
		const relevantIndexColumnLikes = relevantIndex.columnLikes;

		if (
			relevantIndex.type === MultiEntry ||
			// the index is useless if another column-like besides the one for the condition is nullable
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndexColumnLikes,
				conditionColumnLike,
			)
		)
			continue;

		const queryKeys = getQueryKeysForEqualityish(
			condition,
			relevantIndexColumnLikes,
		);
		const sortingCriteria = getSortingCriteriaFromIndex(
			sortingConditions,
			relevantIndex,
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

interface PositionalRangeCandidates {
	/** For composite keys where the relevant range condition isn't leftmost, so we need to use the domain for column-likes we find and pad em */
	domains_: KeyGroup[];

	/** The relevant range we're working with, whose values are sourced from the condition itself */
	focusRange_: Omit<StorageKeyRange, "only">;

	/** For cases where the terminal range condition is exclusive (> or <) and so we need to pad the rest of the composite (if the condition's column-like is not rightmost) for correctness */
	suffix_?: {
		gt?: MAX_QUERY_RANGE_KEY | null;
		lt?: MIN_QUERY_RANGE_KEY | MAX_QUERY_RANGE_KEY;
	};
}

interface _IdealIndexForRangeish extends IdealIndexBase<NonMultiEntryIdx> {
	mode_: "query";

	/** At least one range that must be queried on the given index.
	 *
	 * For more than a single range, union the results of the queried ranges.
	 */
	ranges_: AtLeastOne<StorageKeyRange>;
}
type IdealIndexForRangeish = _IdealIndexForRangeish | IdealIndexForScanOnly;

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const _collectPositionalRangeCandidates = (
	condition: RangeishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): PositionalRangeCandidates | undefined => {
	const { type: conditionType, columnLike_: conditionColumnLike } = condition;
	const candidates: PositionalRangeCandidates = {
		domains_: [],
		focusRange_: {},
	};

	let hasSeenConditionColumnLike = false,
		enumeratedKeyCount = 1;

	for (const indexColumnLike of indexColumnLikes) {
		if (areColumnLikesEqual(conditionColumnLike, indexColumnLike)) {
			hasSeenConditionColumnLike = true;

			const isOneSidedRange = conditionType === "gt" || conditionType === "lt";
			const focusRange = isOneSidedRange
				? {
						[condition.type]: {
							key: condition.queryKey_,
							open: !condition.inclusive_,
						},
					}
				: {
						gt: {
							key: condition.min_.queryKey_,
							open: !condition.min_.inclusive_,
						},
						lt: {
							key: condition.max_.queryKey_,
							open: !condition.max_.inclusive_,
						},
					};

			// When a one-sided bound applies to a non-leftmost column, it can spill into sibling domain blocks (e.g., `gt(age, 5)` on [status, age] could match rows from different status values (e.g status is an enum for 'pending' | 'completed')).
			// To restrict results to the current domain block and prevent matching undesirables, clamp the range by closing the opposite end.
			if (isOneSidedRange && candidates.domains_.length)
				focusRange[conditionType === "gt" ? "lt" : "gt"] = {
					key:
						conditionType === "gt" ? MAX_QUERY_RANGE_KEY : MIN_QUERY_RANGE_KEY,
					open: false,
				};

			candidates.focusRange_ = focusRange;
		} else if (hasSeenConditionColumnLike) {
			// for trailing padding
			candidates.suffix_ =
				conditionType === "gt"
					? {
							// For age > 5, on index [status, age, city], ["a", 5, "NYC"] > ["a", 5] but not ["a", 5, MAX_QUERY_RANGE_KEY] since the bound MUST sit above every row with the age of 5
							gt: condition.inclusive_ ? null : MAX_QUERY_RANGE_KEY,
						}
					: conditionType === "lt"
						? {
								// Somewhat similar logic to `gt`
								lt: condition.inclusive_
									? MAX_QUERY_RANGE_KEY
									: MIN_QUERY_RANGE_KEY,
							}
						: {
								gt: condition.min_.inclusive_ ? null : MAX_QUERY_RANGE_KEY,
								lt: condition.max_.inclusive_
									? MAX_QUERY_RANGE_KEY
									: MIN_QUERY_RANGE_KEY,
							};

			// we don't need to iterate more once we know at least one trailing column-like exists
			break;
		} else {
			// for preceding padding
			const domains = getKeyDomainFromColumnLike(indexColumnLike);

			if (!domains.length) return;

			candidates.domains_.push(domains);
			enumeratedKeyCount *= domains.length;
		}

		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;
	}

	return candidates;
};

const _enumerateCompositesFromRangeCandidates = ({
	domains_,
	focusRange_,
	suffix_,
}: PositionalRangeCandidates): ReadonlyArray<StorageKeyRange> => {
	if (!domains_.length && !suffix_) return [focusRange_];

	return domains_
		.reduce<KeyGroup[]>(
			(combinedDomains, domain) =>
				combinedDomains.flatMap((partialDomain) =>
					domain.map((member) => [...partialDomain, member]),
				),
			// One empty prefix, so the domains are still enumerated when there are no preceding domains
			[[]],
		)
		.map<typeof focusRange_>((combinedDomain) => {
			const range: typeof focusRange_ = {};

			if (focusRange_.gt)
				range.gt = {
					...focusRange_.gt,
					key: [
						...combinedDomain,
						focusRange_.gt.key,
						// Append the suffix if present
						...(suffix_?.gt != null ? [suffix_.gt] : []),
					],
				};

			if (focusRange_.lt)
				range.lt = {
					...focusRange_.lt,
					key: [...combinedDomain, focusRange_.lt.key],
					// Append the suffix if present
					...(suffix_?.lt != null ? [suffix_.lt] : []),
				};

			return range;
		});
};

const getQueryKeysForRangeish = (
	condition: RangeishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): AtLeastOne<StorageKeyRange> | undefined => {
	const candidates = _collectPositionalRangeCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	return assertAtLeastOne(_enumerateCompositesFromRangeCandidates(candidates));
};

const compareIdealIndexesForRangeish: CompareIdealIndexes<
	IdealIndexForRangeish
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	if (challenger.mode_ === "query" && existing.mode_ === "query") {
		// More ranges means more queries that must be union-ed
		if (challenger.ranges_.length !== existing.ranges_.length)
			return challenger.ranges_.length < existing.ranges_.length
				? challenger
				: existing;

		// This comment is mostly dead code rn.
		// // Prefer fully bounded ranges over partially bounded ones (might delete this if nearly useless)
		// const countRangeBounds = (range: StorageKeyRange) =>
		// 	(range.gt ? 1 : 0) + (range.lt ? 1 : 0);
		// const challengerSmallestBound = Math.min(
		// 	...challenger.ranges_.map(countRangeBounds),
		// );
		// const existingSmallestBound = Math.min(
		// 	...existing.ranges_.map(countRangeBounds),
		// );

		// if (challengerSmallestBound !== existingSmallestBound)
		// 	return challengerSmallestBound > existingSmallestBound
		// 		? challenger
		// 		: existing;
	}

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger,
		existing,
		sortingConditions,
	);

	return challenger === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForRangeishCondition: GetIdealIndexForValueComparison<
	RangeishCondition,
	IdealIndexForRangeish
> = (condition, sortingConditions) => {
	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForRangeish | undefined;

	for (const relevantIndex of relevantIndexes) {
		const relevantIndexColumnLikes = relevantIndex.columnLikes;

		if (
			relevantIndex.type === MultiEntry ||
			// the index is useless if another column-like besides the one for the condition is nullable
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndexColumnLikes,
				conditionColumnLike,
			)
		)
			continue;

		const queryRanges = getQueryKeysForRangeish(
			condition,
			relevantIndexColumnLikes,
		);
		const sortingCriteria = getSortingCriteriaFromIndex(
			sortingConditions,
			relevantIndex,
		);

		const candidateIdealIndex: IdealIndexForRangeish = queryRanges
			? {
					index_: relevantIndex,
					mode_: "query",
					ranges_: queryRanges,
					sort_: sortingCriteria,
				}
			: { index_: relevantIndex, mode_: "scan", sort_: sortingCriteria };

		idealIndex = compareIdealIndexesForRangeish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};

interface _IdealIndexForHasishCondition
	extends IdealIndexBase<MultiEntryIdxBuilderResult> {
	mode_: "query";

	range_: StorageKeyRange;
}
type IdealIndexForHasishCondition = _IdealIndexForHasishCondition;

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

const compareIdealIndexesForHasish: CompareIdealIndexes<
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
		if (relevantIndex.type !== MultiEntry) continue;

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

const compareIdealIndexesForScanOnly: CompareIdealIndexes<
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
	if (!isCustomCondition(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForScanOnly | undefined;

	for (const relevantIndex of relevantIndexes) {
		if (
			relevantIndex.type === MultiEntry ||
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

/**
 * The best index for an `AND` condition is the one that stuffs the most sub-conditions in (composite or not), and every stuffed condition is written off from in-memory filtering. The only thing that outranks absorption is a more-cardinal alternative; a conventionally-unique index fully fulfilled by equality-ish conditions yields at-most-~1 rows per key combination.
 *
 * Composite stuffing follows Postgres' multicolumn B-tree rules (https://www.postgresql.org/docs/current/indexes-multicolumn.html): equality constraints chain on leading columns, the first non-equality column contributes at most one inequality that terminates the chain, and constraints to the right of it can't reduce the scanned portion of the index (they stay residual and must be filtered on the results).
 */
interface IdealIndexForAndCondition
	extends IdealIndexBase<AnyIdxBuilderResult> {
	/** Conditions left over for in-memory filtering. When `mustScan_`, this includes ALL sub-conditions */
	filter_: ReadonlyArray<QueryCondition>;

	/** Conditions stuffed into the index, in the same order as the index's column-likes so they can be lowered to a query.
	 *
	 * Empty if `mustScan_` cus a scanned index answers none of the conditions on its own
	 */
	matched_: ReadonlyArray<ValueComparisonCondition>;

	/** When `true`, the index can't be lowered to a query, so every sub-condition must be re-evaluated in-memory against each scanned row */
	mustScan_: boolean;
}

/** Equality-ish condition with a unique / primary key (since it results in at-most ~1 or few results) */
const isAndConditionIndexMostCardinal = (
	candidate: IdealIndexForAndCondition,
): boolean => {
	const { index_, matched_ } = candidate;

	return (
		isIndexConventionallyUnique(index_) &&
		// index (composite or not) is fully fulfilled by the matched conditions
		matched_.length === index_.columnLikes.length &&
		matched_.every(
			(condition) =>
				condition.type === "eq" ||
				(condition.type === "inArray" && !condition.negated),
		)
	);
};

const compareIndexesForAndCondition = (
	challenger?: IdealIndexForAndCondition,
	existing?: IdealIndexForAndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	if (!challenger || !existing) return challenger ?? existing;

	const doesChallengerAbsorbMoreConditions =
		challenger.matched_.length > existing.matched_.length;

	if (challenger.mustScan_ && existing.mustScan_)
		return doesChallengerAbsorbMoreConditions ? challenger : existing;
	// If our index requires a scan anyway, we can't get *any* worse
	if (challenger.mustScan_) return existing;
	if (existing.mustScan_) return challenger;

	// Ensure we always use the most cardinal index (~1 or few results when queried)
	const isChallengerMostCardinal = isAndConditionIndexMostCardinal(challenger);
	const isExistingMostCardinal = isAndConditionIndexMostCardinal(existing);
	if (isChallengerMostCardinal !== isExistingMostCardinal)
		return isChallengerMostCardinal ? challenger : existing;

	// At this point, we may be able to shave off the semi-expensive cost of sorting
	if (
		sortingConditions &&
		canSortingCriteriaBeDelegatedToIndexOrdering(challenger.sort_) &&
		!canSortingCriteriaBeDelegatedToIndexOrdering(existing.sort_)
	)
		return challenger;

	// Whatever composite key that absorbs the most amount of conditions (to reduce filtering work)
	if (doesChallengerAbsorbMoreConditions) return challenger;

	return existing;
};

const isIndexDisqualifiedByNullMatchingConditions = (
	indexColumnLikes: ReadonlyArray<ColumnLike>,
	subConditions: ReadonlyArray<QueryCondition>,
): boolean =>
	subConditions.some(
		(condition) =>
			isCustomCondition(condition) &&
			getColumnFromColumnLike(condition.columnLike_)["~cfg"].isNullable &&
			isColumnLikeInIndex(indexColumnLikes, condition.columnLike_),
	);

type CompositableCondition = EqualityishCondition | RangeishCondition;

/** Builds a chain of conditions that can be used to query composite indexes */
const buildCompositeConditionChain = (
	indexColumnLikes: ReadonlyArray<ColumnLike>,
	subConditions: ReadonlyArray<QueryCondition>,
): ReadonlyArray<CompositableCondition> | undefined => {
	// For each index, try to create the longest composite
	const compositeConditionChain: CompositableCondition[] = [];

	// To know when the loop broke and what other index column-likes to check for nullability
	let i = 0;

	for (; i < indexColumnLikes.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const indexColumnLike = indexColumnLikes[i]!;

		let chainableEqualityishCondition: EqualityishCondition | undefined;
		let terminalRangeishCondition: RangeishCondition | undefined;

		for (const condition of subConditions) {
			const conditionType = condition.type;

			// Positive equality-ish conditions can be chained and are our best case so we can break the loop early
			if (
				(conditionType === "eq" ||
					(conditionType === "inArray" && !condition.negated)) &&
				areColumnLikesEqual(condition.columnLike_, indexColumnLike)
			) {
				chainableEqualityishCondition = condition;
				break;
			}
			// Range-ish conditions can be used in composites BUT terminate the chain, hence they'll be only used as a last resort
			else if (
				(conditionType === "gt" ||
					conditionType === "lt" ||
					conditionType === "range") &&
				areColumnLikesEqual(condition.columnLike_, indexColumnLike)
			) {
				terminalRangeishCondition = condition;
			}
		}

		if (chainableEqualityishCondition)
			compositeConditionChain.push(chainableEqualityishCondition);
		else if (terminalRangeishCondition) {
			// Can't chain any more so quit the column-like iteration
			compositeConditionChain.push(terminalRangeishCondition);
			i++; // Incremented since we're the terminal condition
			break;
		}
		// Missing a condition to continue the chain so quit with what we already have
		else break;
	}

	const unboundColumnLikes = indexColumnLikes.slice(i);

	// Rows absent under an unbound nullable member can't match a condition that excludes null, so such members are exempt
	if (isAnyOtherColumnLikeInIndexNullable(unboundColumnLikes)) {
		const exemptedColumnLikes = new Set<ColumnLike>();

		for (const subCondition of subConditions) {
			if (
				!isCustomCondition(subCondition) &&
				subCondition.type !== "not" &&
				subCondition.type !== "and" &&
				subCondition.type !== "or"
			) {
				exemptedColumnLikes.add(subCondition.columnLike_);
			}
		}

		if (
			isAnyOtherColumnLikeInIndexNullable(
				unboundColumnLikes,
				...exemptedColumnLikes,
			)
		)
			return;
	}

	return compositeConditionChain;
};

type GetIdealIndexForSubCondition<
	TQueryCondition extends QueryCondition = QueryCondition,
> = (
	queryCondition: TQueryCondition,
	siblingConditions: Iterable<QueryCondition>,
	sortingConditions?: AtLeastOneOrderByCondition,
) => IdealIndexForAndCondition | undefined;

const getIdealIndexForCompositableSubCondition: GetIdealIndexForSubCondition<
	CompositableCondition
> = (compositableCondition, _siblingConditions, sortingConditions) => {
	// Negated inArray cannot use indexes
	if (compositableCondition.type === "inArray" && compositableCondition.negated)
		return;

	// Collect the iterable into a reusable array
	const siblingConditions = [..._siblingConditions];
	const allSubConditions = [
		compositableCondition,
		...siblingConditions,
	] as const;

	const columnLike = compositableCondition.columnLike_;
	const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

	let bestFoundIndex: IdealIndexForAndCondition | undefined;

	for (const index of relevantIndexes) {
		const { columnLikes: indexColumnLikes, type: indexType } = index;

		// useless for these conditions
		if (indexType === IdxBuilderTypeEnum.MultiEntry) continue;

		// Best case; we have a unique / primary non-composite key on an equality, so we can use that directly!
		if (
			indexColumnLikes.length === 1 &&
			isIndexConventionallyUnique(index) &&
			isColumnLikeLeftmostInIndex(indexColumnLikes, columnLike) &&
			!isAnyOtherColumnLikeInIndexNullable(indexColumnLikes, columnLike)
		)
			return {
				filter_: siblingConditions,
				index_: index,
				matched_: [compositableCondition],
			};

		const possibleCompositeConditionChain = buildCompositeConditionChain(
			indexColumnLikes,
			allSubConditions,
		);

		if (!possibleCompositeConditionChain) continue;

		const possibleAndConditionIndex: IdealIndexForAndCondition = {
			// Exclude matched conditions
			filter_: allSubConditions.filter((subCondition) =>
				possibleCompositeConditionChain.every(
					// We can use reference equality here since no new conditions are ever created during this
					(compositeCondition) => compositeCondition !== subCondition,
				),
			),
			index_: index,
			matched_: possibleCompositeConditionChain,
			// If the chain is empty, we can't directly query the index and must fallback to a scan
			mustScan_: !possibleCompositeConditionChain.length,
		};

		bestFoundIndex = compareIndexesForAndCondition(
			possibleAndConditionIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};

const getIdealIndexForSubCondition: GetIdealIndexForSubCondition = (
	queryCondition,
	siblingConditions,
	sortingConditions,
) => {
	switch (queryCondition.type) {
		case "eq":
		case "inArray":
		case "gt":
		case "lt":
		case "range":
			return getIdealIndexForCompositableSubCondition(
				queryCondition,
				siblingConditions,
				sortingConditions,
			);
		// None of these can do anything special with a composite
		case "like":
		case "isNull":
		case "custom":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt": {
			const IdealIndex =
				getIdealIndexForValueComparisonCondition(queryCondition);

			if (IdealIndex) {
				const materializedSiblingConditions = [...siblingConditions];

				if (
					!isIndexDisqualifiedByNullMatchingConditions(
						IdealIndex.index_.columnLikes,
						materializedSiblingConditions,
					)
				)
					return {
						filter_: materializedSiblingConditions,
						index_: IdealIndex.index_,
						matched_: [queryCondition],
						mustScan_: IdealIndex.mustScan_,
					};
			}

			return;
		}
		case "and":
		case "or":
		case "not":
			return;
		default:
			throw DrizzlidbError.fromNever(queryCondition);
	}
};

function* getSiblingConditions(
	subConditions: Iterable<QueryCondition>,
	focusCondition: QueryCondition,
): Generator<QueryCondition> {
	for (const subCondition of subConditions) {
		if (subCondition.id !== focusCondition.id) yield subCondition;
	}
}

/**
 * Gets the best usable index for an `AND` condition. Said best index MUST return the smallest pool of values, since there may be residual conditions for in-memory filtering, and must have the least expensive filtering.
 *
 * Ranking is done in order:
 *
 * - Equality-ish condition with a unique / primary non-composite key (since it results in at-most 1 result for eq and likely a few for inArray) + residual condition filtering
 * - Whatever key (composite or not, but preferably composite) that absorbs the most amount of conditions (to reduce filtering work) + residual condition filtering
 *
 */
export const getIdealIndexForAndCondition = (
	{ conditions_: subConditions }: AndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	let bestFoundIndex: IdealIndexForAndCondition | undefined;

	for (const [_, subCondition] of subConditions) {
		const newlyFoundIndex = getIdealIndexForSubCondition(
			subCondition,
			getSiblingConditions(subConditions.values(), subCondition),
			sortingConditions,
		);

		bestFoundIndex = compareIndexesForAndCondition(
			newlyFoundIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};
