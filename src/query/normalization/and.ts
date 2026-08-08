import {
	type AdapterSortableValue,
	compareSortableValues,
	getDifferenceOfSortableValues,
	getIntersectionOfSortableValues,
	getUnionOfSortableValues,
} from "@/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import {
	AndCondition,
	type ConditionColumnLikeId,
	type ConditionId,
	type EqualityCondition,
	FullyBoundedRangeCondition,
	type GreaterThanCondition,
	InArrayCondition,
	type LessThanCondition,
	type QueryCondition,
} from "../conditions/where";
import { normalizeInArrayCondition } from "./inArray";
import {
	deduplicatePartiallyBoundedRangeConditions,
	expandNestedConditions,
} from "./shared/range";
import type { LogicalComparisonConditionNormalizer } from "./shared/types";
import {
	chainValueConditonMapKeys,
	normalizeOtherRelevantConditionsInLogicalComparisonCondition,
} from "./shared/util";

type AndConditionNormalizer =
	LogicalComparisonConditionNormalizer<AndCondition>;

interface ConditionLike {
	id: ConditionId;
	inclusive_: boolean;
	value_: AdapterSortableValue;
}

const validateEqualityAndGreaterThanCondition = (
	equalityCondition: EqualityCondition,
	gtCondition: ConditionLike,
) => {
	const comparison = compareSortableValues(
		equalityCondition.value_,
		gtCondition.value_,
	);

	if (
		!(
			// `and(eq(foo, 10), gt(foo, 5))` -> `eq(foo, 10)`.
			(
				comparison === 1 ||
				// `and(eq(foo, 10), gte(foo, 10))` -> `eq(foo, 10)`.
				(comparison === 0 && gtCondition.inclusive_)
			)
		)
	) {
		// `and(eq(foo, 10), gt(foo, 15))` -> throw error.
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidQuery,
			message: `Equality condition '${equalityCondition.id}' exists outside of greater-than range '${gtCondition.id}'`,
		});
	}
};

const validateEqualityAndLessThanCondition = (
	equalityCondition: EqualityCondition,
	ltCondition: ConditionLike,
) => {
	const comparison = compareSortableValues(
		equalityCondition.value_,
		ltCondition.value_,
	);

	if (
		!(
			// `and(eq(foo, 2), lt(foo, 5))` -> `eq(foo, 2)`.
			(
				comparison === -1 ||
				// `and(eq(foo, 10), lte(foo, 10))` -> `eq(foo, 10)`.
				(comparison === 0 && ltCondition.inclusive_)
			)
		)
	) {
		// `and(eq(foo, 10), lt(foo, 5))` -> throw error.
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidQuery,
			message: `Equality condition '${equalityCondition.id}' exists outside of less-than range '${ltCondition.id}'`,
		});
	}
};

/**
 * When normalizing for equality, the ideal output should only have a single value comparison condition (`eq`) per column-like since that is the narrowest choice.
 */
const validateEqualityConditionsConstraint: AndConditionNormalizer = ({
	nonValueConditions_,
	valueConditions_,
}) => {
	const { eq, gt, inArray, like, lt, range } = valueConditions_;

	// Maps of conditions that won't have entries affecting the same column as the `eq` conditions since we're filtering them out
	const trimmedGtConditions = new Map(gt);
	const trimmedLtConditions = new Map(lt);
	const trimmedInArrayConditions = new Map(inArray);
	const trimmedRangeConditions = new Map(range);

	for (const [columnLikeId, equalityConditions] of eq) {
		const likeConditions = like.get(columnLikeId) ?? [];

		if (likeConditions.length)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Equality conditions are incompatible with like conditions. Got: ${likeConditions.map((condition) => condition.id).join(", ")}`,
			});

		if (equalityConditions.length > 1)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Multiple equality conditions detected in "and" comparison condition. Got: ${equalityConditions.map((condition) => condition.id).join(", ")}`,
			});

		const equalityCondition = equalityConditions[0];

		if (!equalityCondition) continue;

		for (const gtCondition of gt.get(columnLikeId) ?? []) {
			validateEqualityAndGreaterThanCondition(equalityCondition, gtCondition);
		}
		trimmedGtConditions.delete(columnLikeId);

		for (const ltCondition of lt.get(columnLikeId) ?? []) {
			validateEqualityAndLessThanCondition(equalityCondition, ltCondition);
		}
		trimmedLtConditions.delete(columnLikeId);

		for (const inArrayCondition of inArray.get(columnLikeId) ?? []) {
			// `and(eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `eq(foo, 3)`.
			const doesIntersectWithArrayValues =
				getIntersectionOfSortableValues(
					[equalityCondition.value_],
					inArrayCondition.value_,
				)[0] === equalityCondition.value_;

			// `and(eq(foo, 7), not(inArray(foo, [1, 2, 3, 4])))` -> `eq(foo, 7)`.
			const doesPassComparison = inArrayCondition.negated
				? !doesIntersectWithArrayValues
				: doesIntersectWithArrayValues;

			if (!doesPassComparison) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InvalidQuery,
					message: `Equality condition '${equalityCondition.id}' exists outside of in-array range '${inArrayCondition.id}'`,
				});
			}
		}
		trimmedInArrayConditions.delete(columnLikeId);

		for (const rangeCondition of range.get(columnLikeId) ?? []) {
			const { id, max_, min_ } = rangeCondition;

			validateEqualityAndGreaterThanCondition(equalityCondition, {
				...min_,
				id,
			});

			validateEqualityAndLessThanCondition(equalityCondition, { ...max_, id });
		}
		trimmedRangeConditions.delete(columnLikeId);
	}

	return AndCondition.from(
		{
			...valueConditions_,
			eq,
			gt: trimmedGtConditions,
			inArray: trimmedInArrayConditions,
			lt: trimmedLtConditions,
			range: trimmedRangeConditions,
		},
		nonValueConditions_,
	);
};

const doesMatchGtCondition = (
	valToCompare: AdapterSortableValue,
	gtValue: AdapterSortableValue,
	inclusive: boolean,
): boolean => {
	const comparison = compareSortableValues(valToCompare, gtValue);

	// `and(inArray(foo, [1, 2, 3]), gt(foo, 2))` -> `inArray(foo, [3])`
	return (
		comparison > 0 ||
		// `and(inArray(foo, [1, 2, 3]), gte(foo, 2))` -> `inArray(foo, [2, 3])`
		(comparison === 0 && inclusive)
	);
};

const doesMatchLtCondition = (
	valToCompare: AdapterSortableValue,
	ltValue: AdapterSortableValue,
	inclusive: boolean,
): boolean => {
	const comparison = compareSortableValues(valToCompare, ltValue);

	// `and(inArray(foo, [1, 2, 3]), lt(foo, 2))` -> `inArray(foo, [1])`
	return (
		comparison < 0 ||
		// `and(inArray(foo, [1, 2, 3]), lte(foo, 2))` -> `inArray(foo, [1, 2,])`
		(comparison === 0 && inclusive)
	);
};

/**
 *  if there are **at least two** `inArray` conditions that affect the **same column**, replace them with a single `inArray` condition containing only values present in every comparison array.
 *
 * `and(inArray(foo, [1, 2, 3]), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [2, 3])`.
 * `and(inArray(foo, [1, 2, 3]), inArray(foo, [3, 4, 5]), inArray(foo, [3, 6, 7]))` -> `inArray(foo, [3])`.
 *
 * if an `inArray` condition affects the **same column** as one or more range conditions, remove all values from the comparison array that do not satisfy the ranges.
 *
 * `and(inArray(foo, [1, 2, 3, 4, 5]), gt(foo, 3))` -> `inArray(foo, [4, 5])`.
 * `and(inArray(foo, [1, 2, 3, 4, 5]), gte(foo, 2), lt(foo, 5))` -> `inArray(foo, [2, 3, 4])`.
 *
 * The aim is to remove all other `gt`, `like`, `lt`, `range`
 */
const normalizeInArrayConditions: AndConditionNormalizer = ({
	nonValueConditions_,
	valueConditions_,
}) => {
	// It is assumed that `eq` has already been handled (which also handles `eq` & `inArray` cases)
	const { gt, like, inArray, lt, range, eq } = valueConditions_;
	const newEqConditions = new Map<ConditionColumnLikeId, EqualityCondition[]>(
		eq as Map<ConditionColumnLikeId, EqualityCondition[]>,
	);
	const newInArrayConditions = new Map<
		ConditionColumnLikeId,
		[InArrayCondition]
	>();

	// For filtering out all entries with the same columns as the ones the `inArray` conditions affect since we're narrowing them away
	const trimmedGtConditions = new Map(gt);
	const trimmedLtConditions = new Map(lt);
	const trimmedRangeConditions = new Map(range);

	for (const [columnLikeId, inArrayConditions] of inArray) {
		const likeConditions = like.get(columnLikeId) ?? [];

		if (likeConditions.length)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `In-array conditions are incompatible with like conditions. Got: ${likeConditions.map((condition) => condition.id).join(", ")}`,
			});

		const { columnLike_ } = inArrayConditions[0] ?? {};

		// No array conditions
		if (!columnLike_) continue;

		const regularInArrayConditionValues: AdapterSortableValue[][] = [];
		const negatedInArrayConditionValues: AdapterSortableValue[][] = [];

		for (const condition of inArrayConditions) {
			if (condition.negated)
				negatedInArrayConditionValues.push(condition.value_);
			else regularInArrayConditionValues.push(condition.value_);
		}

		// `and(inArray(foo, [1, 2, 3]), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [2, 3])`.
		const intersectionOfRegularInArrayValues = getIntersectionOfSortableValues(
			...regularInArrayConditionValues,
		);

		// `and(not(inArray(foo, [1, 2, 3])), not(inArray(foo, [2, 3, 4])))` -> `not(inArray(foo, [1, 2, 3, 4]))`.
		const unionOfNegatedInArrayValues = getUnionOfSortableValues(
			...negatedInArrayConditionValues,
		);

		// `and(inArray(foo, [2, 3]), not(inArray(foo, [1, 2, 3, 4])))` -> `inArray(foo, [1, 4])`
		let resolvedRegularInArrayValues = getDifferenceOfSortableValues(
			intersectionOfRegularInArrayValues,
			unionOfNegatedInArrayValues,
		);

		for (const { inclusive_, value_: gtValue } of gt
			.get(columnLikeId)
			?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchGtCondition(valToCompare, gtValue, inclusive_),
			);
		}
		trimmedGtConditions.delete(columnLikeId);

		for (const { inclusive_, value_: ltValue } of lt
			.get(columnLikeId)
			?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchLtCondition(valToCompare, ltValue, inclusive_),
			);
		}
		trimmedLtConditions.delete(columnLikeId);

		for (const { max_, min_ } of range.get(columnLikeId)?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchGtCondition(valToCompare, min_.value_, min_.inclusive_) &&
					doesMatchLtCondition(valToCompare, max_.value_, max_.inclusive_),
			);
		}
		trimmedRangeConditions.delete(columnLikeId);

		const normalizedCondition = normalizeInArrayCondition(
			new InArrayCondition(columnLike_, resolvedRegularInArrayValues),
		);

		if (normalizedCondition?.type === "inArray")
			newInArrayConditions.set(columnLikeId, [normalizedCondition]);
		else if (normalizedCondition?.type === "eq")
			newEqConditions.set(columnLikeId, [normalizedCondition]);
	}

	return AndCondition.from(
		{
			...valueConditions_,
			eq: newEqConditions,
			gt: trimmedGtConditions,
			inArray: newInArrayConditions,
			lt: trimmedLtConditions,
			range: trimmedRangeConditions,
		},
		nonValueConditions_,
	);
};

/** Assumptions:
 *
 * - Seperate `gt` and `lt` conditions affecting the same column have been reduced to, at most, 1 from previous normalization
 */
const normalizePartiallyBoundedRangesToFullyBoundedRange: AndConditionNormalizer =
	({ valueConditions_, nonValueConditions_ }) => {
		const { gt, lt } = valueConditions_;
		const trimmedGtConditions = new Map<
			ConditionColumnLikeId,
			GreaterThanCondition[]
		>();
		const trimmedLtConditions = new Map<
			ConditionColumnLikeId,
			LessThanCondition[]
		>();
		const newRangeConditions = new Map<
			ConditionColumnLikeId,
			[FullyBoundedRangeCondition]
		>();

		// We just wanna join related `gt` and `lt` together into a single `range`

		for (const columnLikeId of chainValueConditonMapKeys(gt, lt)) {
			if (
				trimmedGtConditions.has(columnLikeId) ||
				trimmedLtConditions.has(columnLikeId)
			)
				continue;

			const [gtCondition] = gt.get(columnLikeId) ?? [];

			const [ltCondition] = lt.get(columnLikeId) ?? [];

			if (!ltCondition && gtCondition) {
				trimmedGtConditions.set(
					columnLikeId,
					(trimmedGtConditions.get(columnLikeId) ?? []).concat(gtCondition),
				);
			} else if (ltCondition && !gtCondition) {
				trimmedLtConditions.set(
					columnLikeId,
					(trimmedLtConditions.get(columnLikeId) ?? []).concat(ltCondition),
				);
			} else if (ltCondition && gtCondition) {
				newRangeConditions.set(columnLikeId, [
					new FullyBoundedRangeCondition(gtCondition, ltCondition),
				]);
			}
		}

		return AndCondition.from(
			{
				...valueConditions_,
				gt: trimmedGtConditions,
				lt: trimmedLtConditions,
				range: newRangeConditions,
			},
			nonValueConditions_,
		);
	};

export const normalizeAndCondition = (
	andCondition: AndCondition,
): QueryCondition | undefined => {
	let normalizedAnd = expandNestedConditions(andCondition);

	normalizedAnd = deduplicatePartiallyBoundedRangeConditions(normalizedAnd);

	normalizedAnd = validateEqualityConditionsConstraint(normalizedAnd);

	normalizedAnd = normalizeInArrayConditions(normalizedAnd);

	normalizedAnd =
		normalizePartiallyBoundedRangesToFullyBoundedRange(normalizedAnd);

	normalizedAnd =
		normalizeOtherRelevantConditionsInLogicalComparisonCondition(normalizedAnd);

	const numberOfConditions = normalizedAnd.conditions_.size;

	if (numberOfConditions > 1) return normalizedAnd;

	if (numberOfConditions === 1)
		return normalizedAnd.conditions_.values().next().value;

	// If no conditions remain, `undefined` is implictly returned since the `and` condition is superfluous
};
