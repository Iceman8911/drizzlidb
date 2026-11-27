import { type AdapterValidKey, isValidAdapterKey } from "@/adapter/shared";
import { areColumnLikesEqual, Column } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { AtLeastOneOrderByCondition } from "@/query/conditions/order-by";
import type {
	LogicalComparisonCondition,
	QueryCondition,
} from "@/query/conditions/where";
import { createInternalError } from "@/shared/error";
import { getValueTypeName } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
} from "@/table/index-builder";
import { isColumnLikeNullable } from "@/table/index-util";
import {
	canSortingCriteriaBeDelegatedToIndexOrdering,
	type SortingCriteria,
} from "../sorting";

/** If the number of catersian combinations exceeds this amount (the max amount of allowed queries), then we give up and fallback to a scan */
export const MAX_ENUMERATED_COMPOSITE_KEYS = 50;

/** A group of related adapter keys.
 *
 * DO NOT USE THIS AS IF IT WERE A COMBINED NORMAL KEY
 */
export type EnumeratedKeyGroup = ReadonlyArray<AdapterValidKey>;

// The best index for any given query condition is one that returns the results with the least (minimal/no filtering, direct querying, etc)
export interface IdealIndexBase<TIndex extends AnyIdxBuilderResult> {
	/** The index to execute queries / scans on */
	index_: TIndex;

	/** If present, a sorting order must be used.
	 *
	 * If an array of order-by conditions, sorting cannot be delegated to index order and must be carried out in-memory.
	 */
	sort_: SortingCriteria;
}

export type CompareIdealIndexesForColumnLike<
	TIdealIndex,
	TUndefined = undefined,
> = (
	refColumnLike: ColumnLike,
	challenger: TIdealIndex | TUndefined,
	existing: TIdealIndex | TUndefined,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | TUndefined;

export type GetIdealIndexForValueComparison<
	TCondition extends QueryCondition,
	TIdealIndex,
> = (
	condition: TCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | undefined;

export const canConditionUseIndexesDirectly = (
	condition: QueryCondition,
): boolean => {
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

function* iterateThroughLogicalComparisonNestedSubConditions(
	parentCondition: LogicalComparisonCondition,
): Generator<Exclude<QueryCondition, LogicalComparisonCondition>> {
	for (const [_, subCondition] of parentCondition.conditions_) {
		if (subCondition.type === "and" || subCondition.type === "or")
			yield* iterateThroughLogicalComparisonNestedSubConditions(subCondition);
		else yield subCondition;
	}
}

export const canConditionMatchNullRowsAndForceFullScan = (
	condition: QueryCondition,
): boolean => {
	switch (condition.type) {
		case "eq":
		case "inArray":
		case "gt":
		case "lt":
		case "range":
		case "like":
		case "isNull":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
			return false;
		case "custom":
			// Null rows may exist if the column-like is nullable and must fall back to a full scan to match them
			return isColumnLikeNullable(condition.columnLike_);
		case "and":
		case "or": {
			for (const subCondition of iterateThroughLogicalComparisonNestedSubConditions(
				condition,
			)) {
				if (
					subCondition.type === "custom" &&
					isColumnLikeNullable(subCondition.columnLike_)
				)
					return true;
			}

			return false;
		}
		case "not":
			throw createInternalError("Found 'not' condition");
	}
};

export const getDomainOfAdapterKeysFromColumnLike = (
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
export const compareIdealIndexesForValueComparison: CompareIdealIndexesForColumnLike<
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
	if (challengerCompositeStatus !== existingCompositeStatus) {
		if (!challengerCompositeStatus) return challenger;

		if (challengerCompositeStatus === "leftmost")
			return existingCompositeStatus ? challenger : existing;

		return existing;
	}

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
		challengerIndex.type !== IdxBuilderTypeEnum.MultiEntry &&
		existingIndex.type !== IdxBuilderTypeEnum.MultiEntry
	)
		return isIndexConventionallyUnique(challengerIndex) ? challenger : existing;

	return existing;
};
