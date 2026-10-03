import { areColumnLikesEqual, getColumnFromColumnLike } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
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
	IsNullCondition,
	QueryCondition,
	RangeishCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import { doesIndexSatisfySorting } from "./sorting";

const canConditionNotUseIndexesDirectly = (
	condition: QueryCondition,
): condition is CustomCondition => condition.type === "custom";

const canConditionMatchNullRows = (
	condition: QueryCondition,
): condition is IsNullCondition | CustomCondition =>
	canConditionNotUseIndexesDirectly(condition) ||
	(condition.type === "isNull" && !condition.negated);

// The best index for any given query condition is one that returns the results with the least (minimal/no filtering, direct querying, etc)

interface BestIndexBase {
	index_: AnyIdxBuilderResult;
}

interface ScanOnlyIndex {
	/** If true, the best index for this column exists but cannot be directly used for a query, i.e, a composite idx on (foo, bar, baz), but the condition only queries `bar`, so a scan + filtering the entire index is required.
	 *
	 * Better than a full scan at the very least.
	 */
	mustScan_?: boolean;
}

interface BestIndexForValueComparisonCondition
	extends BestIndexBase,
		ScanOnlyIndex {}

type IntermediateIndexForValueComparisonCondition =
	BestIndexForValueComparisonCondition &
		({ composite_: false } | { composite_: true; isLeftmost_?: boolean });

const getBetterIntermediateIndexForValueComparisonCondition = (
	challenger?: IntermediateIndexForValueComparisonCondition,
	existing?: IntermediateIndexForValueComparisonCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IntermediateIndexForValueComparisonCondition | undefined => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// A directly-queryable index beats one that must be scanned + filtered
	if (challenger.mustScan_ !== existing.mustScan_)
		return challenger.mustScan_ ? existing : challenger;

	// Row sets are identical across valid candidates, so preferring one that satisfies the requested sorting trades nothing away for a free sort
	if (sortingConditions) {
		const doesChallengerSatisfySorting = doesIndexSatisfySorting(
			sortingConditions,
			challenger.index_,
		);
		const doesExistingSatisfySorting = doesIndexSatisfySorting(
			sortingConditions,
			existing.index_,
		);

		if (doesChallengerSatisfySorting !== doesExistingSatisfySorting)
			return doesChallengerSatisfySorting ? challenger : existing;
	}

	// Shape: non-composite > composite-leftmost
	if (
		(!challenger.composite_ && existing.composite_) ||
		(challenger.composite_ &&
			challenger.isLeftmost_ &&
			existing.composite_ &&
			!existing.isLeftmost_)
	)
		return challenger;

	return existing;
};

const getIntermediateIndexForColumnLikeIfAny = (
	index: AnyIdxBuilderResult,
	comparisonColumnLike: ColumnLike,
	mustScan_: boolean,
): IntermediateIndexForValueComparisonCondition | undefined => {
	// multi-entry indexes are handled elsewhere
	if (index.type === IdxBuilderTypeEnum.MultiEntry) return;

	const [firstColumnLike, ...otherColumnLikes] = index.columnLikes;

	if (areColumnLikesEqual(firstColumnLike, comparisonColumnLike)) {
		if (!otherColumnLikes.length)
			return { composite_: false, index_: index, mustScan_ };

		if (!isAnyOtherColumnLikeInIndexNullable(otherColumnLikes))
			return { composite_: true, index_: index, isLeftmost_: true, mustScan_ };
	}

	if (
		otherColumnLikes.length &&
		!isAnyOtherColumnLikeInIndexNullable([firstColumnLike]) &&
		isColumnLikeInIndex(otherColumnLikes, comparisonColumnLike) &&
		!isAnyOtherColumnLikeInIndexNullable(otherColumnLikes, comparisonColumnLike)
	)
		return { composite_: true, index_: index, mustScan_ };
};

/**
 * Ranking is done in order:
 *
 * - Non-composite key
 * - Composite key with the condition's column-like at leftmost with no other nullable column
 * - Composite key with the condition's column-like at any position and no other nullable column (the index must be scanned and filtered)
 *
 * NOTE: In the case for 'has*' conditions, the 'best' index is the first found multi-entry index. No other conditions rely on multi entry indexes
 *
 * NOTE: Composite indexes, in which any column is nullable (besides the one we want to query in specific), are useless here since if the value of a column-like under the index (for any given row) is `null`, that entire row isn't indexed AT ALL
 */
export const getBestIndexForValueComparisonCondition = (
	condition: ValueComparisonCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): BestIndexForValueComparisonCondition | undefined => {
	const conditionType = condition.type;

	if (canConditionNotUseIndexesDirectly(condition)) return;

	let bestFoundIntermediateIndex:
		| IntermediateIndexForValueComparisonCondition
		| undefined;

	const columnLike = condition.columnLike_;
	const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

	for (const index of relevantIndexes) {
		switch (conditionType) {
			// Equality and ranges can be directly translated to queries
			case "eq":
			case "gt":
			case "lt":
			case "range":
			case "inArray":
			// `isNull` and `notIsNull` could potentially be reduced to queries too
			case "isNull":
			case "like": {
				const isScanOnly =
					conditionType === "like" ||
					(conditionType === "inArray" && condition.negated);

				const intermediateCandidate = getIntermediateIndexForColumnLikeIfAny(
					index,
					columnLike,
					isScanOnly,
				);

				const possibleIndexCandidate =
					getBetterIntermediateIndexForValueComparisonCondition(
						intermediateCandidate,
						bestFoundIntermediateIndex,
						sortingConditions,
					);

				if (possibleIndexCandidate)
					bestFoundIntermediateIndex = possibleIndexCandidate;

				break;
			}

			// Only capable of using multi-entry indexes (when positive), which can also never be composite
			case "has":
			case "hasBetween":
			case "hasGt":
			case "hasLt": {
				// Positive forms are served directly by a multiEntry index, which negated forms can never use: rows with `[]` are absent from it yet match `notHas*`
				if (!condition.negated) {
					if (index.type !== IdxBuilderTypeEnum.MultiEntry) continue;
					return { index_: index };
				}

				// Negated form so scan whatever regular/composite index covers the column instead
				const possibleIndexCandidate =
					getBetterIntermediateIndexForValueComparisonCondition(
						getIntermediateIndexForColumnLikeIfAny(index, columnLike, true),
						bestFoundIntermediateIndex,
						sortingConditions,
					);

				if (possibleIndexCandidate)
					bestFoundIntermediateIndex = possibleIndexCandidate;

				break;
			}
			// for ts to be happy but this is unnecessary
			case "custom":
				return;
			default:
				throw DrizzlidbError.fromNever(conditionType);
		}

		// A non-composite winner can still lose to a composite satisfying the requested sorting, so the search must continue while sorting conditions are being considered
		if (
			!sortingConditions &&
			!bestFoundIntermediateIndex?.composite_ &&
			!bestFoundIntermediateIndex?.mustScan_
		)
			break;
	}

	if (bestFoundIntermediateIndex)
		return {
			index_: bestFoundIntermediateIndex.index_,
			// Both isNull polarities can be exactly served by an index and would be handled rather differently anyway :p
			...(conditionType !== "isNull" && {
				mustScan_:
					bestFoundIntermediateIndex.mustScan_ ||
					(bestFoundIntermediateIndex.composite_ &&
						!bestFoundIntermediateIndex.isLeftmost_),
			}),
		};
};

interface BestIndexForAndCondition extends BestIndexBase, ScanOnlyIndex {
	/** Other conditions that could not be put into the query */
	filter_: ReadonlyArray<QueryCondition>;

	/** Matched conditions in the same order as what the index expects, so it can be lowered to a query  */
	matched_: ReadonlyArray<ValueComparisonCondition>;
}

/** Equality-ish condition with a unique / primary key (since it results in at-most ~1 or few results) */
const isAndConditionIndexMostCardinal = (
	candidate: BestIndexForAndCondition,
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

const getBetterIndexForAndCondition = (
	challenger?: BestIndexForAndCondition,
	existing?: BestIndexForAndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): BestIndexForAndCondition | undefined => {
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
		doesIndexSatisfySorting(sortingConditions, challenger.index_) &&
		!doesIndexSatisfySorting(sortingConditions, existing.index_)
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
			canConditionMatchNullRows(condition) &&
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
				!canConditionMatchNullRows(subCondition) &&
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

type GetBestIndexForSubCondition<
	TQueryCondition extends QueryCondition = QueryCondition,
> = (
	queryCondition: TQueryCondition,
	siblingConditions: Iterable<QueryCondition>,
	sortingConditions?: AtLeastOneOrderByCondition,
) => BestIndexForAndCondition | undefined;

const getBestIndexForCompositableSubCondition: GetBestIndexForSubCondition<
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

	let bestFoundIndex: BestIndexForAndCondition | undefined;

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

		const possibleAndConditionIndex: BestIndexForAndCondition = {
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

		bestFoundIndex = getBetterIndexForAndCondition(
			possibleAndConditionIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};

const getBestIndexForSubCondition: GetBestIndexForSubCondition = (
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
			return getBestIndexForCompositableSubCondition(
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
			const bestIndex = getBestIndexForValueComparisonCondition(queryCondition);

			if (bestIndex) {
				const materializedSiblingConditions = [...siblingConditions];

				if (
					!isIndexDisqualifiedByNullMatchingConditions(
						bestIndex.index_.columnLikes,
						materializedSiblingConditions,
					)
				)
					return {
						filter_: materializedSiblingConditions,
						index_: bestIndex.index_,
						matched_: [queryCondition],
						mustScan_: bestIndex.mustScan_,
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
export const getBestIndexForAndCondition = (
	{ conditions_: subConditions }: AndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): BestIndexForAndCondition | undefined => {
	let bestFoundIndex: BestIndexForAndCondition | undefined;

	for (const [_, subCondition] of subConditions) {
		const newlyFoundIndex = getBestIndexForSubCondition(
			subCondition,
			getSiblingConditions(subConditions.values(), subCondition),
			sortingConditions,
		);

		bestFoundIndex = getBetterIndexForAndCondition(
			newlyFoundIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};
