import type { StorageKeyRange } from "@/adapter/base";
import type { AdapterValidKey } from "@/adapter/shared";
import { areColumnLikesEqual } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import { filterIterable } from "@/shared/iteration";
import type { AtLeastOne } from "@/shared/types/util";
import { assertAtLeastOne } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
} from "@/table/index-builder";
import { getRelevantIndexesForColumnLike } from "@/table/index-util";
import type { AtLeastOneOrderByCondition } from "../../conditions/order-by";
import type {
	AndCondition,
	ConditionId,
	EqualityishCondition,
	QueryCondition,
	RangeishCondition,
} from "../../conditions/where";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "../constants";
import {
	canSortingCriteriaBeDelegatedToIndexOrdering,
	getSortingCriteriaFromIndex,
} from "../sorting";
import { getIdealIndexForHasishCondition } from "./hasish-condition";
import {
	getIdealIndexForScanOnlyCondition,
	type IdealIndexForScanOnly,
} from "./scan-only-condition";
import {
	canConditionMatchNull,
	type EnumeratedKeyGroup,
	getDomainOfAdapterKeysFromColumnLike,
	type IdealIndexBase,
	MAX_ENUMERATED_COMPOSITE_KEYS,
} from "./shared";

interface _IdealIndexForAndCondition
	extends IdealIndexBase<AnyIdxBuilderResult> {
	/** Other sub-conditions that could not be absorbed into a range */
	filter_: ReadonlyArray<QueryCondition>;

	/** Sub-conditions absorbed into the query */
	matched_: AtLeastOne<QueryCondition>;

	mode_: "query";

	/** A list of ranges to query and optionally do filtering produced from at least one sub-condition */
	ranges_: AtLeastOne<StorageKeyRange>;
}

type IdealIndexForAndCondition =
	| _IdealIndexForAndCondition
	| IdealIndexForScanOnly;

/** Equality-ish condition with a unique / primary key (since it results in at-most ~1 or few results) */
const isIdealIndexMostCardinal = (
	candidate: IdealIndexForAndCondition,
): boolean =>
	candidate.mode_ === "query" &&
	isIndexConventionallyUnique(candidate.index_) &&
	candidate.matched_.length === candidate.index_.columnLikes.length &&
	candidate.matched_.every(
		(condition) =>
			condition.type === "eq" ||
			(condition.type === "inArray" && !condition.negated),
	);

const compareIndexesForAndCondition = (
	challenger?: IdealIndexForAndCondition,
	existing?: IdealIndexForAndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	if (!challenger || !existing) return challenger ?? existing;

	// If both candidates are scans, then go with whatever has free sorting in the index
	if (challenger.mode_ === "scan" && existing.mode_ === "scan")
		return typeof challenger.sort_ === "string" ? challenger : existing;

	// If either index requires a scan anyway, we can't get *any* worse
	if (challenger.mode_ === "scan") return existing;
	if (existing.mode_ === "scan") return challenger;

	const doesChallengerAbsorbMoreConditions =
		challenger.filter_.length < existing.filter_.length;

	// Ensure we always use the most cardinal index (~1 or few results when queried)
	const isChallengerMostCardinal = isIdealIndexMostCardinal(challenger);
	const isExistingMostCardinal = isIdealIndexMostCardinal(existing);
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

type CompositableCondition = EqualityishCondition | RangeishCondition;
type CompositableConditionMap = Map<ConditionId, CompositableCondition>;

interface CompositeChainBase {
	/** All conditions that contributed to creating the finalized range(s) */
	absorbedConditions_: CompositableConditionMap;

	/** Each group consists of a union of keys that equality comparisons can be done against; either from an EQ or INARRAY condition, or the enum of keys for the given column-like's domain.  */
	equalityKeyGroups_: EnumeratedKeyGroup[];
}

interface CompositeChainWithoutTerminalRange extends CompositeChainBase {
	/** If a non-zero number, represents how many trailing column-likes exist after the condition's column-like in the composite index. */
	trailingRangeCount_: number;

	type_: "eq";
}

interface CompositeChainWithTerminalRange extends CompositeChainBase {
	range_: Omit<StorageKeyRange, "only">;

	/** For cases where the terminal range condition is exclusive (> or <) and so we need to pad the rest of the composite (if the condition's column-like is not rightmost) for correctness */
	suffix_?: {
		gt?: MAX_QUERY_RANGE_KEY | null;
		lt?: MIN_QUERY_RANGE_KEY | MAX_QUERY_RANGE_KEY;
	};

	type_: "range";
}

type CompositeChain =
	| CompositeChainWithTerminalRange
	| CompositeChainWithoutTerminalRange;

// TODO: Maybe optimise these loops??

const findMatchingCompositableCondition = (
	refColumnLike: ColumnLike,
	conditions: Iterable<QueryCondition>,
	excluded: ReadonlyMap<ConditionId, CompositableCondition>,
): CompositableCondition | undefined => {
	let terminalRange: RangeishCondition | undefined;

	for (const condition of conditions) {
		const isEqualityish =
			condition.type === "eq" ||
			(condition.type === "inArray" && !condition.negated);
		const isRangeish =
			condition.type === "gt" ||
			condition.type === "lt" ||
			condition.type === "range";

		if (!isEqualityish && !isRangeish) continue;

		if (
			areColumnLikesEqual(refColumnLike, condition.columnLike_) &&
			!excluded.has(condition.id)
		) {
			if (isEqualityish) return condition;
			else if (isRangeish) terminalRange = condition;
		}
	}

	// Fallback to the terminal range since it's our best option where no equalityish condition exists
	return terminalRange;
};

/** Inspired by ./equalityish-condition.ts and ./rangeish-condition.ts
 *
 * The chain is built with (in descending order):
 * 	- Equalityish conditions with a matching column-like
 * 	- Rangeish conditions (if any, which terminate the chain)
 * 	- Column-like domains (if any)
 */
const buildCompositeChain = (
	andCondition: AndCondition,
	indexColumnLikes: ReadonlyArray<ColumnLike>,
): CompositeChain | undefined => {
	let hasChainTerminated = false,
		enumeratedKeyCount = 1,
		chain: CompositeChain = {
			absorbedConditions_: new Map(),
			equalityKeyGroups_: [],
			trailingRangeCount_: 0,
			type_: "eq",
		};

	for (const indexColumnLike of indexColumnLikes) {
		if (canConditionMatchNull(andCondition, indexColumnLike)) return;

		const compositableCondition = findMatchingCompositableCondition(
			indexColumnLike,
			andCondition.conditions_.values(),
			chain.absorbedConditions_,
		);

		if (!hasChainTerminated) {
			if (compositableCondition) {
				chain.absorbedConditions_.set(
					compositableCondition.id,
					compositableCondition,
				);

				switch (compositableCondition.type) {
					case "eq":
						chain.equalityKeyGroups_.push([compositableCondition.queryKey_]);
						break;
					case "inArray": {
						chain.equalityKeyGroups_.push(compositableCondition.queryKey_);
						enumeratedKeyCount *= compositableCondition.queryKey_.length;
						break;
					}
					case "gt":
					case "lt":
						chain = {
							...chain,
							range_: {
								[compositableCondition.type]: {
									key: compositableCondition.queryKey_,
									open: !compositableCondition.inclusive_,
								},
							},
							type_: "range",
						};
						hasChainTerminated = true;
						break;
					case "range":
						chain = {
							...chain,
							range_: {
								gt: {
									key: compositableCondition.min_.queryKey_,
									open: !compositableCondition.min_.inclusive_,
								},
								lt: {
									key: compositableCondition.max_.queryKey_,
									open: !compositableCondition.max_.inclusive_,
								},
							},
							type_: "range",
						};
						hasChainTerminated = true;
						break;

					default:
						throw DrizzlidbError.fromNever(compositableCondition);
				}
			} else {
				// Useful domains for keeping the chain going.
				const domain = getDomainOfAdapterKeysFromColumnLike(indexColumnLike);

				if (domain.length) {
					chain.equalityKeyGroups_.push(domain);

					enumeratedKeyCount *= domain.length;
				} else {
					// The domain is the last resort, so if it doesn't exist, the chain is terminated
					hasChainTerminated = true;

					// Since the domain wasn't used, this counts as part of the trailing count
					if (chain.type_ === "eq") chain.trailingRangeCount_++;
				}
			}
		} else {
			// chain has terminated so account for trailing column-likes that could not be chained (if any)
			if (chain.type_ === "eq") chain.trailingRangeCount_++;
			else {
				// suffixes to match values properly when trailing column-likes exist
				chain.suffix_ = {
					gt: chain.range_.gt?.open ? MAX_QUERY_RANGE_KEY : null,
					lt: chain.range_.lt
						? chain.range_.lt.open
							? MIN_QUERY_RANGE_KEY
							: MAX_QUERY_RANGE_KEY
						: undefined,
				};

				// we don't need to iterate more once we know at least one trailing column-like exists after the trminal range
				break;
			}
		}

		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;
	}

	return chain;
};

/** Expands the keygroups and similar cartesian style, producing a union of ranges that can be evaluated
 *
 * Returns `undefined` when nothing was absorbed into the chain (caller should find a better index or fallback to a scan )
 */
const enumerateCompositeChain = (
	chain: CompositeChain,
): AtLeastOne<StorageKeyRange> | undefined => {
	// It's technically possible for this to be empty if only domains were enumerated
	if (!chain.absorbedConditions_.size) return;

	// One empty prefix seed, so chains with a terminal range but no preceding keys still enumerate
	const prefixes = chain.equalityKeyGroups_.reduce<AdapterValidKey[][]>(
		(combinedPrefixes, group) =>
			combinedPrefixes.flatMap((prefix) =>
				group.map((key) => [...prefix, key]),
			),
		[[]],
	);

	if (chain.type_ === "eq") {
		// No trailing ranges so just direct convert to storage ranges
		if (chain.trailingRangeCount_ === 0)
			return assertAtLeastOne(
				prefixes.map((key) => ({
					// biome-ignore lint/style/noNonNullAssertion: <Guaranteed by check>
					only: key.length === 1 ? key[0]! : key,
				})),
			);

		// Trailing ranges need to be padded with sentinels
		const minSuffix = new Array<MIN_QUERY_RANGE_KEY>(
			chain.trailingRangeCount_,
		).fill(MIN_QUERY_RANGE_KEY);
		const maxSuffix = new Array<MAX_QUERY_RANGE_KEY>(
			chain.trailingRangeCount_,
		).fill(MAX_QUERY_RANGE_KEY);

		return assertAtLeastOne(
			prefixes.map((prefix) => ({
				gt: { key: [...prefix, ...minSuffix], open: false },
				lt: { key: [...prefix, ...maxSuffix], open: false },
			})),
		);
	}

	const hasTrailingColumns = !!chain.suffix_;

	return assertAtLeastOne(
		prefixes.map((prefix) => {
			const range: StorageKeyRange = {};

			if (chain.range_.gt) {
				const gtSuffix = chain.suffix_?.gt;
				range.gt = {
					key:
						prefix.length || hasTrailingColumns
							? [
									...prefix,
									chain.range_.gt.key,
									...(gtSuffix == null ? [] : [gtSuffix]),
								]
							: chain.range_.gt.key,
					open: chain.range_.gt.open,
				};

				// One-sided lower bound spills into sibling prefix blocks (e.g gt(age, 5) on [status, age] matches ("b", 2)), so confine to the current block
				if (!chain.range_.lt && prefix.length)
					range.lt = { key: [...prefix, MAX_QUERY_RANGE_KEY], open: false };
			}

			if (chain.range_.lt) {
				const ltSuffix = chain.suffix_?.lt;
				range.lt = {
					key:
						prefix.length || hasTrailingColumns
							? [
									...prefix,
									chain.range_.lt.key,
									...(ltSuffix == null ? [] : [ltSuffix]),
								]
							: chain.range_.lt.key,
					open: chain.range_.lt.open,
				};

				// Mirror of the gt clamp for one-sided upper bounds
				if (!chain.range_.gt && prefix.length)
					range.gt = { key: [...prefix, MIN_QUERY_RANGE_KEY], open: false };
			}

			return range;
		}),
	);
};

type GetIdealIndexForSubCondition<
	TQueryCondition extends QueryCondition = QueryCondition,
> = (
	queryCondition: TQueryCondition,
	parentCondition: AndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
) => IdealIndexForAndCondition | undefined;

const getIdealIndexForCompositableSubCondition: GetIdealIndexForSubCondition<
	CompositableCondition
> = (compositableCondition, andCondition, sortingConditions) => {
	// Negated inArray cannot use indexes
	if (compositableCondition.type === "inArray" && compositableCondition.negated)
		return;

	const columnLike = compositableCondition.columnLike_;
	const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

	let bestFoundIndex: IdealIndexForAndCondition | undefined;

	for (const index of relevantIndexes) {
		const { columnLikes: indexColumnLikes, type: indexType } = index;

		if (
			// useless for these conditions
			indexType === IdxBuilderTypeEnum.MultiEntry
		)
			continue;

		const possibleChain = buildCompositeChain(andCondition, indexColumnLikes);

		// No usable chain for the index
		if (!possibleChain) continue;

		const { absorbedConditions_ } = possibleChain,
			enumeratedRanges = enumerateCompositeChain(possibleChain),
			sortingCriteria = getSortingCriteriaFromIndex(
				sortingConditions,
				index,
				enumeratedRanges?.length ?? 0,
			);
		const possibleAndConditionIndex: IdealIndexForAndCondition =
			enumeratedRanges
				? {
						// Exclude matched conditions
						filter_: [
							...filterIterable(
								andCondition.conditions_.values(),
								(subCondition) => !absorbedConditions_.has(subCondition.id),
							),
						],
						index_: index,
						matched_: assertAtLeastOne([...absorbedConditions_.values()]),
						mode_: "query",
						ranges_: enumeratedRanges,
						sort_: sortingCriteria,
					}
				: { index_: index, mode_: "scan", sort_: sortingCriteria };
		bestFoundIndex = compareIndexesForAndCondition(
			possibleAndConditionIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};

function* getSiblingConditions(
	andCondition: AndCondition,
	focusCondition: QueryCondition,
): Generator<QueryCondition> {
	for (const subCondition of andCondition.conditions_.values()) {
		if (subCondition.id !== focusCondition.id) yield subCondition;
	}
}

const getIdealIndexForSubCondition: GetIdealIndexForSubCondition = (
	focusCondition,
	andCondition,
	sortingConditions,
) => {
	switch (focusCondition.type) {
		case "eq":
		case "inArray":
		case "gt":
		case "lt":
		case "range":
			return getIdealIndexForCompositableSubCondition(
				focusCondition,
				andCondition,
				sortingConditions,
			);
		// None of these can do anything special with a composite
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt": {
			const idealIndex = getIdealIndexForHasishCondition(
				focusCondition,
				sortingConditions,
			);

			if (idealIndex)
				return idealIndex.mode_ === "query"
					? {
							filter_: [...getSiblingConditions(andCondition, focusCondition)],
							index_: idealIndex.index_,
							matched_: [focusCondition],
							mode_: "query",
							ranges_: [idealIndex.range_],
							sort_: idealIndex.sort_,
						}
					: idealIndex;

			return;
		}
		case "like":
		case "isNull":
		case "custom": {
			const idealIndex = getIdealIndexForScanOnlyCondition(
				focusCondition,
				sortingConditions,
			);

			if (idealIndex) {
				if (
					idealIndex.index_.columnLikes.every(
						(columnLike) => !canConditionMatchNull(andCondition, columnLike),
					)
				)
					return {
						index_: idealIndex.index_,
						mode_: "scan",
						sort_: idealIndex.sort_,
					};
			}

			return;
		}
		case "and":
		case "or":
		case "not":
			return;
		default:
			throw DrizzlidbError.fromNever(focusCondition);
	}
};

/**
 * Gets the best usable index for an `AND` condition. Said best index MUST return the smallest pool of values, since there may be residual conditions for in-memory filtering, and must have the least expensive filtering.
 *
 * Ranking is done in order:
 *
 * - Equality-ish condition with a unique / primary key (since it results in at-most 1 result for eq and likely a few for inArray) + residual condition filtering
 * - Whatever key (composite or not, but preferably composite) that absorbs the most amount of conditions (to reduce filtering work) + residual condition filtering
 *
 */
export const getIdealIndexForAndCondition = (
	andCondition: AndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	let idealIndex: IdealIndexForAndCondition | undefined;

	for (const subCondition of andCondition.conditions_.values()) {
		const newlyFoundIndex = getIdealIndexForSubCondition(
			subCondition,
			andCondition,
			sortingConditions,
		);

		idealIndex = compareIndexesForAndCondition(
			newlyFoundIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};
