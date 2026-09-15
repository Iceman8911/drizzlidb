import {
	areColumnLikesEqual,
	getColumnFromColumnLike,
	getTableFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import { mapIterable } from "@/shared/iteration";
import type { AtLeastOne } from "@/shared/types/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	type RegularIdxBuilderResult,
} from "@/table/index-builder";
import type {
	AndCondition,
	ConditionId,
	EqualityCondition,
	GreaterThanCondition,
	InArrayCondition,
	LessThanCondition,
	QueryCondition,
	RangeCondition,
	ValueComparisonCondition,
} from "../conditions/where";

interface MustScan {
	/** If true, an index for this columns exists but can't be directly used for a query, i.e, a composite idx on (foo, bar, baz), but the condition only queries `bar` */
	mustScan_?: boolean;
}

interface BestQueryableIndexForCondition {
	index_: AnyIdxBuilderResult;
}

interface BestQueryableIndexForValueComparisonCondition
	extends BestQueryableIndexForCondition,
		MustScan {}

interface BestQueryableIndexForAndCondition
	extends BestQueryableIndexForCondition,
		MustScan {
	/** To be used for in memory filtering after querying / scanning */
	filterConditions_: ReadonlyArray<QueryCondition>;

	/** Conditions that must be used with the index, additionally, they **ARE** in the same order as the index's keypath */
	queryableConditions_: AtLeastOne<ValueComparisonCondition>;
}

type AtLeastOneColumnLike = AtLeastOne<ColumnLike>;

const isIndexComposite = (indexColumnLikes: AtLeastOneColumnLike): boolean =>
	indexColumnLikes.length > 1;

const isColumnLikeLeftmostInIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean => areColumnLikesEqual(indexColumnLikes[0], columnLike);

const isColumnLikeLeftmostInNonCompositeIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean =>
	!isIndexComposite(indexColumnLikes) &&
	isColumnLikeLeftmostInIndex(indexColumnLikes, columnLike);

const isColumnLikeInIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean =>
	indexColumnLikes.some((indexColumnLike) =>
		areColumnLikesEqual(indexColumnLike, columnLike),
	);

const isAnyOtherColumnLikeInIndexNullable = (
	indexColumnLikes: AtLeastOneColumnLike,
	...exemptedColumnLikes: ReadonlyArray<ColumnLike>
): boolean =>
	indexColumnLikes.some(
		(indexColumnLike) =>
			getColumnFromColumnLike(indexColumnLike)["~cfg"].isNullable &&
			exemptedColumnLikes.every(
				(exempted) => !areColumnLikesEqual(indexColumnLike, exempted),
			),
	);

const getRelevantIndexesForColumnLike = (
	columnLike: ColumnLike,
): ReadonlyArray<AnyIdxBuilderResult> =>
	getTableFromColumnLike(columnLike).keysFor(columnLike);

/** Whether a `null` value for the condition's column-like can never satisfy the condition, meaning
 * rows absent from an index (due to a `null` under the column-like) can't match it anyway
 */
const doesConditionExcludeNull = (
	condition: ValueComparisonCondition,
): boolean =>
	condition.type === "eq" ||
	condition.type === "gt" ||
	condition.type === "lt" ||
	condition.type === "range" ||
	// A negated "inArray" surviving normalization matches `null`, so it doesn't exclude it
	(condition.type === "inArray" && !condition.negated) ||
	// `not(isNull())` asserts presence outright
	(condition.type === "isNull" && condition.negated);

/** Higher tier = more desirable index when all else is equal (PK > unique > regular; multi-entry ranks last) */
const getIndexTier = (index: AnyIdxBuilderResult): number =>
	index.type === IdxBuilderTypeEnum.PK
		? 3
		: index.type === IdxBuilderTypeEnum.Uniq
			? 2
			: index.type === IdxBuilderTypeEnum.Idx
				? 1
				: 0;

/** Returns whichever index sits on the higher tier (PK > unique > regular), ties resolved in favor of the challenger so that the last-found index of a tier wins */
const getHigherTierIndex = (
	incumbent: AnyIdxBuilderResult | undefined,
	challenger: AnyIdxBuilderResult,
): AnyIdxBuilderResult => {
	if (!incumbent || getIndexTier(challenger) >= getIndexTier(incumbent))
		return challenger;

	return incumbent;
};

/**
 *  The 'best' index applicable for a value comparison condition depends on a few properties in order of decreasing 'desirability' (assuming that the condition itself can be expressed / applied to ranges):
 *
 * - Primary non-composite key
 * - Secondary unique non-composite index
 * - Secondary regular non-composite index
 * - Primary composite key with the condition's column-like at leftmost and no column is nullable
 * - Secondary unique composite index with the condition's column-like at leftmost and no column is nullable
 * - Secondary regular composite index with the condition's column-like at leftmost and no column is nullable
 * - Primary composite key with the condition's column-like at any position and no column is nullable
 * - Secondary unique composite index with the condition's column-like at any position and no column is nullable
 * - Secondary regular composite index with the condition's column-like at any position and no column is nullable
 *
 * NOTE: In the case for 'has*' conditions, the 'best' index is the first found multi-entry index.
 *
 * NOTE: Composite indexes, in which any column is nullable (besides the one we want to query in specific), are useless here since if the value of a column-like under the index (for any given row) is `null`, that entire row isn't indexed AT ALL
 */
export const getBestQueryableIndexForValueComparisonCondition = (
	queryCondition: ValueComparisonCondition,
): BestQueryableIndexForValueComparisonCondition | undefined => {
	const columnLike = queryCondition.columnLike_;
	const { pk: primaryKey, skMap: secondaryKeyMap } =
		getColumnFromColumnLike(columnLike).table;
	const primaryKeyColumnLikes = primaryKey.columnLikes;

	// The best composite fallback of each desirability class (directly queryable beats scannable; the highest tier wins within a class)
	let foundQueryableCompositeIndex: AnyIdxBuilderResult | undefined;
	let foundScannableCompositeIndex: AnyIdxBuilderResult | undefined;

	switch (queryCondition.type) {
		case "eq":
		case "gt":
		case "lt":
		case "range":
		case "inArray": {
			// If a negated "inArray" condition survives normalization, then indexes aren't sufficient for efficient querying
			if (queryCondition.type === "inArray" && queryCondition.negated) return;

			const isColumnLikeLeftmostInPrimaryKey = isColumnLikeLeftmostInIndex(
				primaryKeyColumnLikes,
				columnLike,
			);

			if (isIndexComposite(primaryKeyColumnLikes)) {
				// Since primary keys can never be made of nullable columns, we don't need to check for that here
				if (isColumnLikeLeftmostInPrimaryKey)
					foundQueryableCompositeIndex = getHigherTierIndex(
						foundQueryableCompositeIndex,
						primaryKey,
					);
				else if (isColumnLikeInIndex(primaryKeyColumnLikes, columnLike))
					foundScannableCompositeIndex = getHigherTierIndex(
						foundScannableCompositeIndex,
						primaryKey,
					);
			} else if (isColumnLikeLeftmostInPrimaryKey)
				return { index_: primaryKey };

			let foundQueryableNonCompositeRegularKey:
				| RegularIdxBuilderResult
				| undefined;

			for (const [_, index] of secondaryKeyMap) {
				switch (index.type) {
					case IdxBuilderTypeEnum.Uniq: {
						const indexColumnLikes = index.columnLikes;

						const isColumnLikeLeftmost = isColumnLikeLeftmostInIndex(
							indexColumnLikes,
							columnLike,
						);

						if (isIndexComposite(indexColumnLikes)) {
							if (
								!isAnyOtherColumnLikeInIndexNullable(
									indexColumnLikes,
									columnLike,
								)
							) {
								if (isColumnLikeLeftmost)
									foundQueryableCompositeIndex = getHigherTierIndex(
										foundQueryableCompositeIndex,
										index,
									);
								else if (isColumnLikeInIndex(indexColumnLikes, columnLike))
									foundScannableCompositeIndex = getHigherTierIndex(
										foundScannableCompositeIndex,
										index,
									);
							}
						} else if (isColumnLikeLeftmost) return { index_: index };

						break;
					}
					case IdxBuilderTypeEnum.Idx: {
						// A non-composite regular index outranks every composite fallback, so once one is found there's nothing left worth collecting for this tier
						if (foundQueryableNonCompositeRegularKey) continue;

						const indexColumnLikes = index.columnLikes;

						const isColumnLikeLeftmost = isColumnLikeLeftmostInIndex(
							indexColumnLikes,
							columnLike,
						);

						if (isIndexComposite(indexColumnLikes)) {
							if (
								!isAnyOtherColumnLikeInIndexNullable(
									indexColumnLikes,
									columnLike,
								)
							) {
								if (isColumnLikeLeftmost) {
									foundQueryableCompositeIndex = getHigherTierIndex(
										foundQueryableCompositeIndex,
										index,
									);
								} else if (isColumnLikeInIndex(indexColumnLikes, columnLike))
									foundScannableCompositeIndex = getHigherTierIndex(
										foundScannableCompositeIndex,
										index,
									);
							}
						} else if (isColumnLikeLeftmost)
							foundQueryableNonCompositeRegularKey = index;

						break;
					}
					case IdxBuilderTypeEnum.MultiEntry:
						break;
					default:
						throw DrizzlidbError.fromNever(index);
				}
			}

			// If we reach here, no non-composite unique index was found, so we can skip this
			if (foundQueryableNonCompositeRegularKey)
				return { index_: foundQueryableNonCompositeRegularKey };

			break;
		}

		case "isNull": {
			// `not(isNull(foo))` targets the entire indexed set of rows (if any index), so any non-composite index should do.
			// `isNull(foo)` however, in the best case requires the difference between all the primary keys in the table and the primary keys of all indexes records (before a final query), which may not really be optimal and as such is downgraded to a plain full scan for now.
			// TODO: Consider the previous comment
			if (!queryCondition.negated) return;

			if (
				isColumnLikeLeftmostInNonCompositeIndex(
					primaryKeyColumnLikes,
					columnLike,
				)
			)
				return { index_: primaryKey };

			for (const [_, key] of secondaryKeyMap) {
				if (
					key.type !== IdxBuilderTypeEnum.MultiEntry &&
					isColumnLikeLeftmostInNonCompositeIndex(key.columnLikes, columnLike)
				)
					return { index_: key };
			}

			return;
		}

		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt": {
			if (queryCondition.negated) return;

			// We need a multientry index for all 'has*' conditions. Multi-entry indexes can't be composite, so matching the column-like at any position is equivalent to matching it leftmost
			for (const [_, index] of secondaryKeyMap) {
				if (
					index.type === IdxBuilderTypeEnum.MultiEntry &&
					isColumnLikeInIndex(index.columnLikes, columnLike)
				)
					return { index_: index };
			}

			break;
		}

		// None of these can be used by indexes
		case "like":
		case "custom":
			return;

		default:
			throw DrizzlidbError.fromNever(queryCondition);
	}

	if (foundQueryableCompositeIndex)
		return { index_: foundQueryableCompositeIndex };

	// We've got a composite index that can't be queried directly, however, an index scan + filtering will likely be more efficient than a full table scan, so we return it as a last resort
	if (foundScannableCompositeIndex)
		return { index_: foundScannableCompositeIndex, mustScan_: true };
};

interface BestCandidateIndexForSubCondition<
	TIndex extends AnyIdxBuilderResult = AnyIdxBuilderResult,
> extends MustScan {
	/** The best index for the given sub condition */
	candidate_: TIndex;

	/** All the column-likes required to directly query the index, in the same order as `candidate_.columnLikes` */
	relevant_: AtLeastOne<ValueComparisonCondition>;
}

type BestCandidateIndexFinderForSubCondition<
	TCondition extends QueryCondition,
> = (
	subCondition: TCondition,
	materializeOtherConditions: () => ReadonlyArray<QueryCondition>,
) => BestCandidateIndexForSubCondition | undefined;

type EqualityishCondition = EqualityCondition | InArrayCondition;
type RangeishCondition =
	| GreaterThanCondition
	| LessThanCondition
	| RangeCondition;

/** Conditions that can form or terminate a composite index bound */
type BoundableCondition = EqualityishCondition | RangeishCondition;

const isEqualityishCondition = (
	condition: QueryCondition,
): condition is EqualityishCondition =>
	condition.type === "eq" || condition.type === "inArray";

const isRangeishCondition = (
	condition: QueryCondition,
): condition is RangeishCondition =>
	condition.type === "gt" ||
	condition.type === "lt" ||
	condition.type === "range";

/** Finds the condition to bind an index column-like with, if any. The first "equalityish" condition on the column-like wins since it can be chained further into the index, else the last "rangeish" one wins since it can only terminate the bound */
const findConditionBindingIndexColumnLike = (
	conditions: ReadonlyArray<QueryCondition>,
	indexColumnLike: ColumnLike,
): BoundableCondition | undefined => {
	let foundEqualityishCondition: EqualityishCondition | undefined;
	let foundRangeishCondition: RangeishCondition | undefined;

	for (const condition of conditions) {
		// An "equalityish" condition can always be chained further, so there's no better one to find
		if (foundEqualityishCondition) break;

		if (isEqualityishCondition(condition)) {
			// A negated "inArray" surviving normalization matches `null`, so it can't be pushed into an index
			if (condition.type === "inArray" && condition.negated) break;

			if (areColumnLikesEqual(condition.columnLike_, indexColumnLike))
				foundEqualityishCondition = condition;
		} else if (isRangeishCondition(condition)) {
			if (areColumnLikesEqual(condition.columnLike_, indexColumnLike))
				foundRangeishCondition = condition;

			break;
		}
	}

	return foundEqualityishCondition ?? foundRangeishCondition;
};

/** Collects the conditions directly usable with a composite index: an equality run along its keypath, optionally terminated by a single rangeish condition. The run ends as soon as no condition can be found for the next keypath column-like, since the index can't be queried past it */
const getConditionsUsableWithCompositeIndex = (
	conditions: ReadonlyArray<QueryCondition>,
	indexColumnLikes: AtLeastOneColumnLike,
): ReadonlyArray<ValueComparisonCondition> => {
	const usableConditions: ValueComparisonCondition[] = [];

	for (const indexColumnLike of indexColumnLikes) {
		const bindingCondition = findConditionBindingIndexColumnLike(
			conditions,
			indexColumnLike,
		);

		if (!bindingCondition) break;

		usableConditions.push(bindingCondition);

		// A rangeish condition terminates the bound, e.g `and(eq(a, 1), eq(b, 2))` can be used with a composite index on (a, b) directly, but `and(gt(a, 1), eq(b, 2))` can only use `gt(a, 1)`, leaving `eq(b, 2)` for in-memory filtering
		if (!isEqualityishCondition(bindingCondition)) break;
	}

	return usableConditions;
};

interface CompositeIndexNullabilityCheck {
	/** Member column-likes exempt from the nullable sweep. Besides the bound ones, ANY member column-like with a null-excluding condition is exempt since rows absent from the index due to a `null` under it can't satisfy the condition anyway, so their absence is harmless */
	exemptedColumnLikes_: ColumnLike[];

	/** Whether some condition positively targets rows absent from the index (`isNull()` on a member column-like), disqualifying the index entirely */
	isDisqualifiedByPositiveIsNull_: boolean;
}

const checkCompositeIndexNullability = (
	conditions: ReadonlyArray<QueryCondition>,
	indexColumnLikes: AtLeastOneColumnLike,
	boundColumnLikes: ReadonlyArray<ColumnLike>,
): CompositeIndexNullabilityCheck => {
	const exemptedColumnLikes = [...boundColumnLikes];
	let isDisqualifiedByPositiveIsNull = false;

	for (const condition of conditions) {
		switch (condition.type) {
			// Logical wrappers are flattened by normalization before planning, so they can't contribute anything here
			case "and":
			case "or":
			case "not":
				break;
			default: {
				const conditionColumnLike = condition.columnLike_;

				if (!isColumnLikeInIndex(indexColumnLikes, conditionColumnLike)) break;

				// `isNull()` on a member column-like targets exactly the rows ABSENT from the index, so the index must not be used at all
				if (condition.type === "isNull" && !condition.negated) {
					isDisqualifiedByPositiveIsNull = true;
					break;
				}

				if (doesConditionExcludeNull(condition))
					exemptedColumnLikes.push(conditionColumnLike);

				break;
			}
		}
	}

	return {
		exemptedColumnLikes_: exemptedColumnLikes,
		isDisqualifiedByPositiveIsNull_: isDisqualifiedByPositiveIsNull,
	};
};

/** Returns whichever candidate sits on the higher index tier (PK > unique > regular), ties resolved in favor of the challenger so that the last-found index of a tier wins */
const getHigherTierCandidate = (
	incumbent: BestCandidateIndexForSubCondition | undefined,
	challenger: BestCandidateIndexForSubCondition,
): BestCandidateIndexForSubCondition => {
	const challengerTier = getIndexTier(challenger.candidate_);

	if (!incumbent || challengerTier >= getIndexTier(incumbent.candidate_))
		return challenger;

	return incumbent;
};

const findBestCandidateIndexForBoundableSubCondition: BestCandidateIndexFinderForSubCondition<
	BoundableCondition
> = (subCondition, materializeOtherConditions) => {
	// negated inArray must degrade to in-memory filtering
	if (subCondition.type === "inArray" && subCondition.negated) return;

	const columnLike = subCondition.columnLike_;

	const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

	const allConditions = materializeOtherConditions().concat(subCondition);

	// The best candidate of each desirability class, consulted in the order they're declared
	let bestQueryableCompositeCandidate:
		| BestCandidateIndexForSubCondition
		| undefined;
	let bestNonCompositeCandidate: BestCandidateIndexForSubCondition | undefined;
	let bestScannableCompositeCandidate:
		| BestCandidateIndexForSubCondition
		| undefined;

	for (const index of relevantIndexes) {
		// Multi-entry indexes can neither be composite nor primary keys, and are only ever used by 'has*' conditions, handled elsewhere
		if (index.type === IdxBuilderTypeEnum.MultiEntry) continue;

		const indexColumnLikes = index.columnLikes;

		if (isIndexComposite(indexColumnLikes)) {
			// Bind as many keypath column-likes of the index with conditions as possible
			const boundConditions = getConditionsUsableWithCompositeIndex(
				allConditions,
				indexColumnLikes,
			);

			const { exemptedColumnLikes_, isDisqualifiedByPositiveIsNull_ } =
				checkCompositeIndexNullability(
					allConditions,
					indexColumnLikes,
					boundConditions.map((condition) => condition.columnLike_),
				);

			// The index is only usable if nothing positively targets the rows it omits and none of its non-exempted member column-likes is nullable, else it could silently drop rows the query needs
			if (
				!isDisqualifiedByPositiveIsNull_ &&
				!isAnyOtherColumnLikeInIndexNullable(
					indexColumnLikes,
					...exemptedColumnLikes_,
				)
			) {
				// If at least one condition got bound, the index can be queried directly, else it can only be scanned
				const canQueryIndexDirectly = boundConditions.length > 0;

				const candidate: BestCandidateIndexForSubCondition =
					canQueryIndexDirectly
						? { candidate_: index, relevant_: boundConditions as never }
						: {
								candidate_: index,
								mustScan_: true,
								// Degenerate binding: only the sub condition itself is relevant, the rest of the keypath is scanned then filtered in memory
								relevant_: [subCondition],
							};

				if (canQueryIndexDirectly)
					bestQueryableCompositeCandidate = getHigherTierCandidate(
						bestQueryableCompositeCandidate,
						candidate,
					);
				else
					bestScannableCompositeCandidate = getHigherTierCandidate(
						bestScannableCompositeCandidate,
						candidate,
					);
			}
		} else {
			// The index / key is based only off the sub condition's column-like, so it's always usable with it
			bestNonCompositeCandidate = getHigherTierCandidate(
				bestNonCompositeCandidate,
				{ candidate_: index, relevant_: [subCondition] },
			);
		}
	}

	return (
		bestQueryableCompositeCandidate ??
		bestNonCompositeCandidate ??
		bestScannableCompositeCandidate
	);
};

const findBestCandidateIndexForAnySubCondition: BestCandidateIndexFinderForSubCondition<
	QueryCondition
> = (subCondition, materializeOtherConditions) => {
	switch (subCondition.type) {
		// Since these are essentially equality checks (inArray can be decomposed into `or(eq(), eq(), ...))`, these are treated specially
		case "eq":
		case "inArray":
		// Rangeish conditions can only ever be the leftmost / terminating bound, however, the same matching logic applies, so they go through the same path to benefit from sibling exemptions
		case "gt":
		case "lt":
		case "range":
			return findBestCandidateIndexForBoundableSubCondition(
				subCondition,
				materializeOtherConditions,
			);

		// These only use multi-entry indexes which can't be composite or primary keys anyway
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt": {
			if (subCondition.negated) return;

			const columnLike = subCondition.columnLike_;

			const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

			for (const index of relevantIndexes) {
				if (
					index.type === IdxBuilderTypeEnum.MultiEntry &&
					isColumnLikeInIndex(index.columnLikes, columnLike)
				) {
					return {
						candidate_: index,
						relevant_: [subCondition],
					};
				}
			}

			return;
		}

		// Unable to directly use indexes
		case "isNull":
		case "custom":
		case "like":
		case "and":
		case "or":
		case "not":
			return;

		default:
			throw DrizzlidbError.fromNever(subCondition);
	}
};

/** Whether a `challenger` candidate beats the `incumbent` as the plan's index: absorbing more conditions wins; ties prefer directly querying over scanning, then the higher index tier (PK > unique > regular) */
const isCandidateIndexBetterThanIncumbent = (
	challenger: BestCandidateIndexForSubCondition,
	incumbent: BestCandidateIndexForSubCondition,
): boolean => {
	const boundConditionCountForChallenger = challenger.relevant_.length;
	const boundConditionCountForIncumbent = incumbent.relevant_.length;

	// The challenger is only worth considering if it absorbs at least as many conditions as the incumbent
	if (boundConditionCountForChallenger !== boundConditionCountForIncumbent)
		return boundConditionCountForChallenger > boundConditionCountForIncumbent;

	// Same number of absorbed conditions: prefer directly querying over scanning
	if (challenger.mustScan_ !== incumbent.mustScan_)
		return !challenger.mustScan_;

	// Both directly queryable: prefer the higher index tier. Two scannable candidates keep the incumbent since neither can be queried directly anyway
	return (
		!challenger.mustScan_ &&
		getIndexTier(challenger.candidate_) > getIndexTier(incumbent.candidate_)
	);
};

const getConditionsOtherThan = (
	conditions: ReadonlyMap<ConditionId, QueryCondition>,
	excludedConditionId: ConditionId,
): QueryCondition[] => {
	const otherConditions: QueryCondition[] = [];

	for (const [conditionId, condition] of conditions) {
		if (conditionId !== excludedConditionId) otherConditions.push(condition);
	}

	return otherConditions;
};

/**
 * Find the most 'desirable' index for the `and` condition in specific. In the sense that such index must consume as many column-likes as possible in order to reduce the conditions to filter the result by. As such, composite indexes are more relevant here and preferred whenever sensible.
 */
export const getBestQueryableIndexForAndCondition = ({
	conditions_: subConditions,
}: AndCondition): BestQueryableIndexForAndCondition | undefined => {
	let foundBestIndex: BestCandidateIndexForSubCondition | undefined;

	// First calculate all the best indexes for each value comparison condition. Non value comparison conditions are skipped and used for filtering instead
	for (const [subConditionId, subCondition] of subConditions) {
		const possibleCandidateIndex = findBestCandidateIndexForAnySubCondition(
			subCondition,
			() => getConditionsOtherThan(subConditions, subConditionId),
		);

		if (
			possibleCandidateIndex &&
			(!foundBestIndex ||
				isCandidateIndexBetterThanIncumbent(
					possibleCandidateIndex,
					foundBestIndex,
				))
		)
			foundBestIndex = possibleCandidateIndex;
	}

	if (!foundBestIndex) return;

	const queryableConditionIdSet = new Set(
		mapIterable(foundBestIndex.relevant_, (condition) => condition.id),
	);

	const filterConditions: QueryCondition[] = [];

	for (const [conditionId, condition] of subConditions) {
		if (!queryableConditionIdSet.has(conditionId))
			filterConditions.push(condition);
	}

	return {
		filterConditions_: filterConditions,
		index_: foundBestIndex.candidate_,
		mustScan_: foundBestIndex.mustScan_,
		queryableConditions_: foundBestIndex.relevant_,
	};
};
