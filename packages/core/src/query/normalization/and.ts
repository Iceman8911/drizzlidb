import type { StorageAdapter } from "@repo/adapter/base";
import type { AdapterValueDirectlyIndexable } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import {
	AndCondition,
	type EqualityCondition,
	FullyBoundedRangeCondition,
	type GreaterThanCondition,
	InArrayCondition,
	type LessThanCondition,
	type QueryCondition,
} from "../conditions/where";
import { normalizeInArrayCondition } from "./inArray";
import { normalizeOrCondition } from "./or";
import {
	deduplicateEqualConditions,
	type QueryNormalizerFunction,
} from "./util";

/** Given an array of conditions, it removes all nested "and"s and flattens their conditions to one level */
const expandNestedAndConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) => {
	const expandedConditions: QueryCondition[] = [];

	for (const conditionToExpand of conditions) {
		if (conditionToExpand.type === "and") {
			expandedConditions.push(
				...expandNestedAndConditions(conditionToExpand.conditions, comparator),
			);
		} else {
			expandedConditions.push(conditionToExpand);
		}
	}

	return expandedConditions;
};

/**
 * if there are **at least two** `gt` or `gte` conditions that affect the **same** column, remove all but the one having the **highest** comparison value.
 *
 * if there are **at least two** `lt` or `lte` conditions that affect the **same** column, remove all but the one having the **lowest** comparison value.
 *
 * E.g.
 *
 * `and(gt(foo, 10), gte(foo, 1), gt(foo, 20), gte(foo, 19))` -> `gt(foo, 20)`
 * `and(gt(foo, 10), gte(foo, 1), gte(foo, 20), gt(foo, 19))` -> `gte(foo, 20)`
 *
 * `and(lt(foo, 10), lte(foo, 1), lt(foo, 20), lte(foo, 19))` -> `lte(foo, 1)`
 * `and(lt(foo, 10), lte(foo, 20), lt(foo, 1), lt(foo, 19))` -> `lt(foo, 1)`
 */
const deduplicatePartiallyBoundedRangeConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) => {
	const lowerBounds = new Map<string, GreaterThanCondition>();
	const upperBounds = new Map<string, LessThanCondition>();
	const otherConditions: QueryCondition[] = [];

	for (const condition of conditions) {
		if (condition.type === "gt") {
			const existing = lowerBounds.get(condition.columnLikeId);

			if (!existing) {
				lowerBounds.set(condition.columnLikeId, condition);
				continue;
			}

			const comparison = comparator(condition.value, existing.value);

			if (comparison > 0) {
				lowerBounds.set(condition.columnLikeId, condition);
			} else if (comparison === 0) {
				// Since their values are equal, use the iterated condition if it's narrower
				if (existing.inclusive && !condition.inclusive) {
					lowerBounds.set(condition.columnLikeId, condition);
				}
			}

			continue;
		}

		if (condition.type === "lt") {
			const existing = upperBounds.get(condition.columnLikeId);

			if (!existing) {
				upperBounds.set(condition.columnLikeId, condition);
				continue;
			}

			const comparison = comparator(condition.value, existing.value);

			if (comparison < 0) {
				upperBounds.set(condition.columnLikeId, condition);
			} else if (comparison === 0) {
				// Since their values are equal, use the iterated condition if it's narrower
				if (existing.inclusive && !condition.inclusive) {
					upperBounds.set(condition.columnLikeId, condition);
				}
			}

			continue;
		}

		otherConditions.push(condition);
	}

	return otherConditions.concat(
		...lowerBounds.values(),
		...upperBounds.values(),
	);
};

/**
 *  if an `eq` condition affects the **same column** as one or more range conditions, keep the `eq` only if it satisfies all of them, else throw
 *
 * `and(eq(foo, 10), gt(foo, 5))` -> `eq(foo, 10)`.
 * `and(eq(foo, 10), lte(foo, 10))` -> `eq(foo, 10)`.
 *
 * if an `eq` condition affects the **same column** as an `inArray` condition, keep the `eq` only if its value is present in the array, else throw
 *
 * `and(eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `eq(foo, 3)`.
 * `and(gte(bar, 5), eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `and(gte(bar, 5), eq(foo, 3))`.
 */
const normalizeEqualityConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) => {
	/** Indexed by the columnLike id to keep track of conditions affecting the same column */
	const equalityConditions = new Map<string, EqualityCondition>();
	const filteredConditions: QueryCondition[] = [];

	for (const iteratedCondition of conditions) {
		if (iteratedCondition.type === "eq") {
			const existing = equalityConditions.get(iteratedCondition.columnLikeId);

			if (existing)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InvalidQuery,
					message: `Multiple equality conditions detected in "and" comparison condition. Already had: ${existing.id}, but then got: ${iteratedCondition.id}`,
				});

			equalityConditions.set(iteratedCondition.columnLikeId, iteratedCondition);
			continue;
		}

		if (
			iteratedCondition.type === "gt" ||
			iteratedCondition.type === "lt" ||
			iteratedCondition.type === "inArray"
		) {
			const existingEqualityCondition = equalityConditions.get(
				iteratedCondition.columnLikeId,
			);

			if (!existingEqualityCondition) {
				filteredConditions.push(iteratedCondition);
				continue;
			}

			const comparison = comparator(
				existingEqualityCondition.value,
				iteratedCondition.value,
			);

			// Check whether the `eq` doesn't intersect the range, and throw if so
			switch (iteratedCondition.type) {
				case "gt": {
					if (
						// `and(eq(foo, 3), gt(foo, 3))`
						(comparison === 0 && !iteratedCondition.inclusive) ||
						// `and(eq(foo, 2), gt(foo, 3))`
						// `and(eq(foo, 1), gte(foo, 3))`
						comparison === -1
					) {
						throw new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.InvalidQuery,
							message: `Equality condition '${existingEqualityCondition.id}' exists outside of greater-than range '${iteratedCondition.id}'`,
						});
					}
					break;
				}
				case "lt": {
					if (
						// `and(eq(foo, 3), lt(foo, 3))`
						(comparison === 0 && !iteratedCondition.inclusive) ||
						// `and(eq(foo, 5), lt(foo, 3))`
						// `and(eq(foo, 4), lt(foo, 3))`
						comparison === 1
					) {
						throw new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.InvalidQuery,
							message: `Equality condition '${existingEqualityCondition.id}' exists outside of less-than range '${iteratedCondition.id}'`,
						});
					}
					break;
				}
				case "inArray": {
					// `and(eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `eq(foo, 3)`.
					const doesEqualityConditionIntersectWithInArrayRange =
						iteratedCondition.value.some(
							(comparisonValue) =>
								comparator(existingEqualityCondition.value, comparisonValue) ===
								0,
						);

					const comparison = iteratedCondition.negated
						? !doesEqualityConditionIntersectWithInArrayRange
						: doesEqualityConditionIntersectWithInArrayRange;

					if (!comparison) {
						throw new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.InvalidQuery,
							message: `Equality condition '${existingEqualityCondition.id}' exists outside of inArray range '${iteratedCondition.id}'`,
						});
					}

					break;
				}
				default:
					throw DrizzlidbError.fromNever(iteratedCondition);
			}
			continue;
		}

		filteredConditions.push(iteratedCondition);
	}

	return filteredConditions.concat(...equalityConditions.values());
};

/** The first prop is what the difference wiil be based off
 *
 * E.g.
 *
 * if a = [1, 2, 3], and b = [2, 3, 4], getDifference(a, b) -> [1]
 */
function getDifference(
	a: AdapterValueDirectlyIndexable[],
	b: AdapterValueDirectlyIndexable[],
	comparator: StorageAdapter["cmp"],
): AdapterValueDirectlyIndexable[] {
	const result: AdapterValueDirectlyIndexable[] = [];

	for (const x of a) {
		if (!b.some((val) => comparator(x, val) === 0)) result.push(x);
	}

	return result;
}

function getIntersection(
	a: AdapterValueDirectlyIndexable[],
	b: AdapterValueDirectlyIndexable[],
	comparator: StorageAdapter["cmp"],
): AdapterValueDirectlyIndexable[] {
	const result: AdapterValueDirectlyIndexable[] = [];

	for (const x of a) {
		if (b.some((val) => comparator(x, val) === 0)) result.push(x);
	}

	return result;
}

function getUnion(
	a: AdapterValueDirectlyIndexable[],
	b: AdapterValueDirectlyIndexable[],
	comparator: StorageAdapter["cmp"],
): AdapterValueDirectlyIndexable[] {
	const result: AdapterValueDirectlyIndexable[] = [];

	for (const x of [...a, ...b]) {
		if (!result.some((val) => comparator(x, val) === 0)) result.push(x);
	}

	return result;
}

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
 */
const normalizeInArrayConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) => {
	/** Indexed by the columnLike id to keep track of conditions affecting the same column */
	const inArrayConditions = new Map<string, InArrayCondition>();
	const filteredConditions: QueryCondition[] = [];

	for (const iteratedCondition of conditions) {
		if (iteratedCondition.type === "inArray") {
			const existingInArrayCondition = inArrayConditions.get(
				iteratedCondition.columnLikeId,
			);

			if (!existingInArrayCondition) {
				inArrayConditions.set(
					iteratedCondition.columnLikeId,
					iteratedCondition,
				);

				continue;
			}

			// encountered another `inArray` condition for the same column
			if (
				existingInArrayCondition.columnLikeId === iteratedCondition.columnLikeId
			) {
				// `and(inArray(foo, [1, 2, 3]), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [2, 3])`.
				if (!existingInArrayCondition.negated && !iteratedCondition.negated) {
					// create a new `inArray` condition with the intersection of the previous 2 to match `and` semantics
					inArrayConditions.set(
						existingInArrayCondition.columnLikeId,
						new InArrayCondition(
							existingInArrayCondition.columnLike,
							getIntersection(
								existingInArrayCondition.value,
								iteratedCondition.value,
								comparator,
							),
							false,
						),
					);

					// `and(not(inArray(foo, [1, 2, 3])), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [4])`.
				} else if (
					existingInArrayCondition.negated &&
					!iteratedCondition.negated
				) {
					inArrayConditions.set(
						existingInArrayCondition.columnLikeId,
						new InArrayCondition(
							existingInArrayCondition.columnLike,
							getDifference(
								iteratedCondition.value,
								existingInArrayCondition.value,
								comparator,
							),
							false,
						),
					);

					// `and(inArray(foo, [1, 2, 3]), not(inArray(foo, [2, 3, 4])))` -> `inArray(foo, [1])`.
				} else if (
					!existingInArrayCondition.negated &&
					iteratedCondition.negated
				) {
					inArrayConditions.set(
						existingInArrayCondition.columnLikeId,
						new InArrayCondition(
							existingInArrayCondition.columnLike,
							getDifference(
								existingInArrayCondition.value,
								iteratedCondition.value,
								comparator,
							),
							false,
						),
					);

					// `and(not(inArray(foo, [1, 2, 3])), not(inArray(foo, [2, 3, 4])))` -> `not(inArray(foo, [1, 2, 3, 4]))`.
				} else if (
					existingInArrayCondition.negated &&
					iteratedCondition.negated
				) {
					inArrayConditions.set(
						existingInArrayCondition.columnLikeId,
						new InArrayCondition(
							existingInArrayCondition.columnLike,
							getUnion(
								existingInArrayCondition.value,
								iteratedCondition.value,
								comparator,
							),
							true,
						),
					);
				}
			}

			continue;
		}

		// Remove comparison values that don't satisfy given ranges
		// `and(inArray(foo, [1, 2, 3, 4, 5]), gt(foo, 3))` -> `inArray(foo, [4, 5])`.
		if (
			(iteratedCondition.type === "gt" || iteratedCondition.type === "lt") &&
			inArrayConditions.has(iteratedCondition.columnLikeId)
		) {
			// biome-ignore lint/style/noNonNullAssertion: <Will not be nullish thanks to the existence check beforehand>
			const existing = inArrayConditions.get(iteratedCondition.columnLikeId)!;

			const filteredValues = existing.value.filter((v) => {
				const cmp = comparator(v, iteratedCondition.value);

				switch (iteratedCondition.type) {
					case "gt":
						return iteratedCondition.inclusive ? cmp >= 0 : cmp > 0;
					case "lt":
						return iteratedCondition.inclusive ? cmp <= 0 : cmp < 0;
					default:
						throw DrizzlidbError.fromNever(iteratedCondition);
				}
			});

			// No values survived filtering => incompatible range + inArray
			// e.g `and(inArray(foo, [1, 2, 3, 4, 5]), gt(foo, 13))` -> throw.
			if (filteredValues.length === 0) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InvalidQuery,
					message: `InArray condition: "${existing.id}" is incompatible with the range condition: "${iteratedCondition.id}"`,
				});
			}

			inArrayConditions.set(
				existing.columnLikeId,
				new InArrayCondition(existing.columnLike, filteredValues, false),
			);
		}
	}

	for (const condition of inArrayConditions.values()) {
		const normalized = normalizeInArrayCondition(condition, comparator);

		if (normalized) filteredConditions.push(normalized);
	}

	return filteredConditions;
};

const normalizePartiallyBoundedRangesToFullyBoundedRange: QueryNormalizerFunction =
	(conditions, comparator) => {
		const partiallyBoundedRanges = new Map<
			string,
			{ gt?: GreaterThanCondition; lt?: LessThanCondition }
		>();
		const filteredConditions: QueryCondition[] = [];

		for (const iteratedCondition of conditions) {
			if (iteratedCondition.type === "gt" || iteratedCondition.type === "lt") {
				const existing =
					partiallyBoundedRanges.get(iteratedCondition.columnLikeId) ?? {};

				if (iteratedCondition.type === "gt") {
					existing.gt = iteratedCondition;
				} else {
					existing.lt = iteratedCondition;
				}

				partiallyBoundedRanges.set(iteratedCondition.columnLikeId, existing);
				continue;
			}

			// Ignore non-partially bounded ranges
			filteredConditions.push(iteratedCondition);
		}

		for (const { gt, lt } of partiallyBoundedRanges.values()) {
			if (gt && lt) {
				// Validate the range
				if (comparator(gt.value, lt.value) > 0)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.InvalidQuery,
						message: `Expected greater-than condition "${gt.id}" to not be more than that of the lesser-than condition "${lt.id}"`,
					});

				// Combine em
				filteredConditions.push(new FullyBoundedRangeCondition(gt, lt));
			} else if (gt) {
				filteredConditions.push(gt);
			} else if (lt) {
				filteredConditions.push(lt);
			}
		}

		return filteredConditions;
	};

const normalizeOrConditions: QueryNormalizerFunction = (
	conditions,
	comparator,
) =>
	conditions.reduce<QueryCondition[]>((normalizedConditions, condition) => {
		if (condition.type === "or") {
			const normalized = normalizeOrCondition(condition, comparator);

			if (normalized) normalizedConditions.push(normalized);
		} else {
			normalizedConditions.push(condition);
		}

		return normalizedConditions;
	}, []);

export const normalizeAndCondition = (
	andCondition: AndCondition,
	comparator: StorageAdapter["cmp"],
): QueryCondition | undefined => {
	let normalizedConditions = expandNestedAndConditions(
		andCondition.conditions,
		comparator,
	);

	normalizedConditions = deduplicateEqualConditions(normalizedConditions);

	normalizedConditions = deduplicatePartiallyBoundedRangeConditions(
		normalizedConditions,
		comparator,
	);

	normalizedConditions = normalizeEqualityConditions(
		normalizedConditions,
		comparator,
	);

	normalizedConditions = normalizeInArrayConditions(
		normalizedConditions,
		comparator,
	);

	normalizedConditions = normalizePartiallyBoundedRangesToFullyBoundedRange(
		normalizedConditions,
		comparator,
	);

	normalizedConditions = normalizeOrConditions(
		normalizedConditions,
		comparator,
	);

	const numberOfConditions = normalizedConditions.length;

	if (numberOfConditions > 1) return new AndCondition(normalizedConditions);

	if (numberOfConditions === 1) return normalizedConditions[0];
};
