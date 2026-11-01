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
import type { AtLeastOneOrderByCondition } from "../../conditions/order-by";
import type {
	AndCondition,
	EqualityishCondition,
	QueryCondition,
	RangeishCondition,
	ValueComparisonCondition,
} from "../../conditions/where";
import { canSortingCriteriaBeDelegatedToIndexOrdering } from "../sorting";
import { doesConditionRequireFullScan, type IdealIndexBase } from "./shared";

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
			doesConditionRequireFullScan(condition) &&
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

			// Positive equality-ish conditions can be chained and are our best case so we can break the sub-loop early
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
	let idealIndex: IdealIndexForAndCondition | undefined;

	for (const [_, subCondition] of subConditions) {
		const newlyFoundIndex = getIdealIndexForSubCondition(
			subCondition,
			getSiblingConditions(subConditions.values(), subCondition),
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
