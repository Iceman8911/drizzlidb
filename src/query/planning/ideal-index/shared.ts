import { type AdapterValidKey, isValidAdapterKey } from "@/adapter/shared";
import { areColumnLikesEqual, Column } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { AtLeastOneOrderByCondition } from "@/query/conditions/order-by";
import type {
	AndCondition,
	CustomCondition,
	OrCondition,
	QueryCondition,
	ValueComparisonCondition,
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
export interface IdealIndexBase<
	TIndex extends AnyIdxBuilderResult = AnyIdxBuilderResult,
> {
	/** The index to execute queries / scans on */
	index_: TIndex;

	/** If an array of order-by conditions, sorting cannot be delegated to index order and must be carried out in-memory, otherwise it can be inlined into the index query/scan. */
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

export function canConditionMatchNull(
	condition: ValueComparisonCondition,
): boolean;
export function canConditionMatchNull(
	condition: Exclude<QueryCondition, ValueComparisonCondition>,
	/** Only useful for AND/OR conditions and is used to figure out what column-like to check the nullability against */
	refColumnLike: ColumnLike,
): boolean;
export function canConditionMatchNull(
	condition: QueryCondition,
	refColumnLike?: ColumnLike,
): boolean;
export function canConditionMatchNull(
	condition: QueryCondition,
	_refColumnLike?: ColumnLike,
): boolean {
	switch (condition.type) {
		case "eq":
		case "inArray":
		case "gt":
		case "lt":
		case "range":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
		case "like":
			return false;
		case "isNull":
			return isColumnLikeNullable(condition.columnLike_) && !condition.negated;
		case "custom":
			return isColumnLikeNullable(condition.columnLike_);
		// Matches `null` if for a given column-like, all sub-conditions targetting the column-like descendants match `null`
		/**
		 * TODO: Consider deeper static analysis to return `false` for queries like
		 *
		 * `and( eq(age, 18), or(eq(name, "Ada"), eq(city, "NY")), or(eq(name, "Bob"), eq(city, "LA")) )` on [age, name] where `name` is nullable (contradictory hidden requirements)
		 */
		case "and": {
			const refColumnLike = _refColumnLike as ColumnLike;
			if (!isColumnLikeNullable(refColumnLike)) return false;

			for (const [_, subCondition] of condition.conditions_) {
				if (
					subCondition.type === "and" ||
					subCondition.type === "or" ||
					subCondition.type === "not"
				) {
					if (!canConditionMatchNull(subCondition, refColumnLike)) return false;
				} else if (
					areColumnLikesEqual(refColumnLike, subCondition.columnLike_) &&
					!canConditionMatchNull(subCondition)
				) {
					return false;
				}
			}
			return true;
		}
		// Matches `null` if at least one descendant can match it
		case "or": {
			const refColumnLike = _refColumnLike as ColumnLike;
			if (!isColumnLikeNullable(refColumnLike)) return false;

			for (const [_, subCondition] of condition.conditions_) {
				if (
					subCondition.type === "and" ||
					subCondition.type === "or" ||
					subCondition.type === "not"
				) {
					if (canConditionMatchNull(subCondition, refColumnLike)) return true;
				} else if (
					// A different column-like in a sibling sub condition is a query that may or may not
					!areColumnLikesEqual(refColumnLike, subCondition.columnLike_) ||
					canConditionMatchNull(subCondition)
				) {
					return true;
				}
			}
			return false;
		}
		case "not":
			throw createInternalError("Found 'not' condition");
	}
}

export function doesConditionForceFullScan(
	condition: ValueComparisonCondition,
): condition is CustomCondition;
export function doesConditionForceFullScan(
	condition: Exclude<QueryCondition, ValueComparisonCondition>,
	refColumnLike: ColumnLike,
): condition is AndCondition | OrCondition;
export function doesConditionForceFullScan(
	condition: QueryCondition,
	refColumnLike?: ColumnLike,
): condition is CustomCondition | AndCondition | OrCondition;
export function doesConditionForceFullScan(
	condition: QueryCondition,
	refColumnLike?: ColumnLike,
): boolean {
	return (
		canConditionMatchNull(condition, refColumnLike) &&
		// Optimizations can be done for positive and negated forms of isNull
		condition.type !== "isNull"
	);
}

export const getDomainOfAdapterKeysFromColumnLike = (
	columnLike: ColumnLike,
): ReadonlyArray<AdapterValidKey> => {
	if (
		// Non-columns aren't supported to have domains atm
		!(columnLike instanceof Column)
	)
		return [];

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

	// Row sets are identical across valid candidates, so preferring one that satisfies the requested sorting trades nothing away for a free sort
	if (sortingConditions) {
		const doesChallengerSatisfySorting =
			canSortingCriteriaBeDelegatedToIndexOrdering(challengerSortCriteria);
		const doesExistingSatisfySorting =
			canSortingCriteriaBeDelegatedToIndexOrdering(existingSortCriteria);

		if (doesChallengerSatisfySorting !== doesExistingSatisfySorting)
			return doesChallengerSatisfySorting ? challenger : existing;
	}

	// A directly-queryable index beats one that must be scanned + filtered
	if (challengerCompositeStatus !== existingCompositeStatus) {
		if (!challengerCompositeStatus) return challenger;

		if (challengerCompositeStatus === "leftmost")
			return existingCompositeStatus ? challenger : existing;

		return existing;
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
