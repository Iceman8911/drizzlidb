import type { StorageKeyRange } from "@/adapter/base";
import { areColumnLikesEqual } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { RangeishCondition } from "@/query/conditions/where";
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

interface PositionalRangeCandidates {
	/** For composite keys where the relevant range condition isn't leftmost, so we need to use the domain for column-likes we find and pad em */
	domains_: EnumeratedKeyGroup[];

	/** The relevant range we're working with, whose values are sourced from the condition itself */
	focusRange_: Omit<StorageKeyRange, "only">;

	/** For cases where the terminal range condition is exclusive (> or <) and so we need to pad the rest of the composite (if the condition's column-like is not rightmost) for correctness */
	suffix_?: {
		gt?: MAX_QUERY_RANGE_KEY | null;
		lt?: MIN_QUERY_RANGE_KEY | MAX_QUERY_RANGE_KEY;
	};
}

interface IdealIndexForRangeishQuery
	extends IdealIndexBase<NonMultiEntryIndex> {
	mode_: "query";

	/** At least one range that must be queried on the given index.
	 *
	 * For more than a single range, union the results of the queried ranges.
	 */
	ranges_: AtLeastOne<StorageKeyRange>;
}
type IdealIndexForRangeish = IdealIndexForRangeishQuery | IdealIndexForScanOnly;

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const collectPositionalRangeCandidates = (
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
			const domains = getDomainOfAdapterKeysFromColumnLike(indexColumnLike);

			if (!domains.length) return;

			candidates.domains_.push(domains);
			enumeratedKeyCount *= domains.length;
		}

		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;
	}

	return candidates;
};

const enumerateCompositesFromRangeCandidates = ({
	domains_,
	focusRange_,
	suffix_,
}: PositionalRangeCandidates): ReadonlyArray<StorageKeyRange> => {
	if (!domains_.length && !suffix_) return [focusRange_];

	return domains_
		.reduce<EnumeratedKeyGroup[]>(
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
					key: [
						...combinedDomain,
						focusRange_.lt.key,
						// Append the suffix if present
						...(suffix_?.lt != null ? [suffix_.lt] : []),
					],
				};

			return range;
		});
};

const getQueryKeysForRangeish = (
	condition: RangeishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): AtLeastOne<StorageKeyRange> | undefined => {
	const candidates = collectPositionalRangeCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	return assertAtLeastOne(enumerateCompositesFromRangeCandidates(candidates));
};

const compareIdealIndexesForRangeish: CompareIdealIndexesForColumnLike<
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
			relevantIndex.type === IdxBuilderTypeEnum.MultiEntry ||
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
			queryRanges?.length ?? 0,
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
