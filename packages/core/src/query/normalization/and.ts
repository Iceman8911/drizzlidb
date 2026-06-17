import {
	type AdapterValidKey,
	compareAdapterKeys,
	getDifferenceOfAdapterKeys,
	getIntersectionOfAdapterKeys,
	getUnionOfAdapterKeys,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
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
	inclusive: boolean;
	value: AdapterValidKey;
}

const validateEqualityAndGreaterThanCondition = (
	equalityCondition: EqualityCondition,
	gtCondition: ConditionLike,
) => {
	const comparison = compareAdapterKeys(
		equalityCondition.value,
		gtCondition.value,
	);

	if (
		!(
			// `and(eq(foo, 10), gt(foo, 5))` -> `eq(foo, 10)`.
			(
				comparison === 1 ||
				// `and(eq(foo, 10), gte(foo, 10))` -> `eq(foo, 10)`.
				(comparison === 0 && gtCondition.inclusive)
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
	const comparison = compareAdapterKeys(
		equalityCondition.value,
		ltCondition.value,
	);

	if (
		!(
			// `and(eq(foo, 2), lt(foo, 5))` -> `eq(foo, 2)`.
			(
				comparison === -1 ||
				// `and(eq(foo, 10), lte(foo, 10))` -> `eq(foo, 10)`.
				(comparison === 0 && ltCondition.inclusive)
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
	nonValueConditions,
	valueConditions,
}) => {
	const { eq, gt, inArray, like, lt, range } = valueConditions;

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
				getIntersectionOfAdapterKeys(
					[equalityCondition.value],
					inArrayCondition.value,
				)[0] === equalityCondition.value;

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
			const { id, max, min } = rangeCondition;

			validateEqualityAndGreaterThanCondition(equalityCondition, {
				...min,
				id,
			});

			validateEqualityAndLessThanCondition(equalityCondition, { ...max, id });
		}
		trimmedRangeConditions.delete(columnLikeId);
	}

	return AndCondition.from(
		{
			...valueConditions,
			eq,
			gt: trimmedGtConditions,
			inArray: trimmedInArrayConditions,
			lt: trimmedLtConditions,
			range: trimmedRangeConditions,
		},
		nonValueConditions,
	);
};

const doesMatchGtCondition = (
	valToCompare: AdapterValidKey,
	gtValue: AdapterValidKey,
	inclusive: boolean,
): boolean => {
	const comparison = compareAdapterKeys(valToCompare, gtValue);

	// `and(inArray(foo, [1, 2, 3]), gt(foo, 2))` -> `inArray(foo, [3])`
	return (
		comparison > 0 ||
		// `and(inArray(foo, [1, 2, 3]), gte(foo, 2))` -> `inArray(foo, [2, 3])`
		(comparison === 0 && inclusive)
	);
};

const doesMatchLtCondition = (
	valToCompare: AdapterValidKey,
	ltValue: AdapterValidKey,
	inclusive: boolean,
): boolean => {
	const comparison = compareAdapterKeys(valToCompare, ltValue);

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
	nonValueConditions,
	valueConditions,
}) => {
	// It is assumed that `eq` has already been handled (which also handles `eq` & `inArray` cases)
	const { gt, like, inArray, lt, range, eq } = valueConditions;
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

		const { columnLike } = inArrayConditions[0] ?? {};

		// No array conditions
		if (!columnLike) continue;

		const regularInArrayConditionValues: AdapterValidKey[][] = [];
		const negatedInArrayConditionValues: AdapterValidKey[][] = [];

		for (const condition of inArrayConditions) {
			if (condition.negated)
				negatedInArrayConditionValues.push(condition.value);
			else regularInArrayConditionValues.push(condition.value);
		}

		// `and(inArray(foo, [1, 2, 3]), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [2, 3])`.
		const intersectionOfRegularInArrayValues = getIntersectionOfAdapterKeys(
			...regularInArrayConditionValues,
		);

		// `and(not(inArray(foo, [1, 2, 3])), not(inArray(foo, [2, 3, 4])))` -> `not(inArray(foo, [1, 2, 3, 4]))`.
		const unionOfNegatedInArrayValues = getUnionOfAdapterKeys(
			...negatedInArrayConditionValues,
		);

		// `and(inArray(foo, [2, 3]), not(inArray(foo, [1, 2, 3, 4])))` -> `inArray(foo, [1, 4])`
		let resolvedRegularInArrayValues = getDifferenceOfAdapterKeys(
			intersectionOfRegularInArrayValues,
			unionOfNegatedInArrayValues,
		);

		for (const { inclusive, value: gtValue } of gt
			.get(columnLikeId)
			?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchGtCondition(valToCompare, gtValue, inclusive),
			);
		}
		trimmedGtConditions.delete(columnLikeId);

		for (const { inclusive, value: ltValue } of lt
			.get(columnLikeId)
			?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchLtCondition(valToCompare, ltValue, inclusive),
			);
		}
		trimmedLtConditions.delete(columnLikeId);

		for (const { max, min } of range.get(columnLikeId)?.values() ?? []) {
			resolvedRegularInArrayValues = resolvedRegularInArrayValues.filter(
				(valToCompare) =>
					doesMatchGtCondition(valToCompare, min.value, min.inclusive) &&
					doesMatchLtCondition(valToCompare, max.value, max.inclusive),
			);
		}
		trimmedRangeConditions.delete(columnLikeId);

		const normalizedCondition = normalizeInArrayCondition(
			new InArrayCondition(columnLike, resolvedRegularInArrayValues),
		);

		if (normalizedCondition?.type === "inArray")
			newInArrayConditions.set(columnLikeId, [normalizedCondition]);
		else if (normalizedCondition?.type === "eq")
			newEqConditions.set(columnLikeId, [normalizedCondition]);
	}

	return AndCondition.from(
		{
			...valueConditions,
			eq: newEqConditions,
			gt: trimmedGtConditions,
			inArray: newInArrayConditions,
			lt: trimmedLtConditions,
			range: trimmedRangeConditions,
		},
		nonValueConditions,
	);
};

/** Assumptions:
 *
 * - Seperate `gt` and `lt` conditions affecting the same column have been reduced to, at most, 1 from previous normalization
 */
const normalizePartiallyBoundedRangesToFullyBoundedRange: AndConditionNormalizer =
	({ valueConditions, nonValueConditions }) => {
		const { gt, lt } = valueConditions;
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
				...valueConditions,
				gt: trimmedGtConditions,
				lt: trimmedLtConditions,
				range: newRangeConditions,
			},
			nonValueConditions,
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

	const numberOfConditions = normalizedAnd.conditions.size;

	if (numberOfConditions > 1) return normalizedAnd;

	if (numberOfConditions === 1)
		return normalizedAnd.conditions.values().next().value;

	// If no conditions remain, `undefined` is implictly returned since the `and` condition is superfluous
};
