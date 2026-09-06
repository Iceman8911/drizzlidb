import {
	type AdapterSortableValue,
	compareSortableValues,
} from "@/adapter/shared";
import type { ColumnLikeId } from "@/column/base";
import type { AtLeastOne } from "@/shared/types/util";
import {
	type ConditionValueId,
	type EqualityCondition,
	GreaterThanCondition,
	InArrayCondition,
	LessThanCondition,
	OrCondition,
	type QueryCondition,
} from "../conditions/where";
import {
	deduplicatePartiallyBoundedRangeConditions as deduplicateRanges,
	expandNestedConditions,
} from "./shared/range";
import type { LogicalComparisonConditionNormalizer } from "./shared/types";
import {
	chainValueConditonMapKeys,
	normalizeOtherRelevantConditionsInLogicalComparisonCondition as normalizeOtherRelevantConditions,
} from "./shared/util";

type OrConditionNormalizer = LogicalComparisonConditionNormalizer<OrCondition>;

type EqConditonMap = Map<ColumnLikeId, ReadonlyArray<EqualityCondition>>;
type GtConditonMap = Map<ColumnLikeId, ReadonlyArray<GreaterThanCondition>>;
type LtConditonMap = Map<ColumnLikeId, ReadonlyArray<LessThanCondition>>;

/**
 * If there exists a `gt` / `gte` condition and a `lt` / `lte` condition
 * targeting the same column, and the greater-than boundary is below the
 * less-than boundary, the union covers the entire column domain.
 *
 * Examples:
 * - `or(gt(foo, 10), lt(foo, 15))` -> `<nothing>`
 * - `or(gte(foo, 10), lt(foo, 10))` -> `<nothing>`
 *
 * The range is only preserved when the two boundaries do not overlap:
 * - `or(gt(foo, 10), lt(foo, 9))` -> `or(gt(foo, 10), lt(foo, 9))`
 * - `or(gte(foo, 10), lt(foo, 10))` -> `<nothing>`
 */
const removeUselessRanges: OrConditionNormalizer = ({
	nonValueConditions_,
	valueConditions_,
}) => {
	const { gt, lt } = valueConditions_;

	const newGtConditionMap: GtConditonMap = new Map();
	const newLtConditionMap: LtConditonMap = new Map();

	for (const columnLikeId of chainValueConditonMapKeys(gt, lt)) {
		// Assumes that both partially bounded range conditions have been deduplicated to at most 1
		const [gtCondition] = gt.get(columnLikeId) ?? [];
		const [ltCondition] = lt.get(columnLikeId) ?? [];

		const newGtConditionsToConcatWith =
			newGtConditionMap.get(columnLikeId) ?? [];
		const newLtConditionsToConcatWith =
			newLtConditionMap.get(columnLikeId) ?? [];

		// If a `gt` / `lt` is missing from the pair, preserve the other existing one
		if (!gtCondition && ltCondition) {
			newLtConditionMap.set(
				columnLikeId,
				newLtConditionsToConcatWith.concat(ltCondition),
			);
			continue;
		} else if (gtCondition && !ltCondition) {
			newGtConditionMap.set(
				columnLikeId,
				newGtConditionsToConcatWith.concat(gtCondition),
			);
			continue;
		} else if (!gtCondition || !ltCondition) continue;

		const comparison = compareSortableValues(
			gtCondition.value_,
			ltCondition.value_,
		);

		// `or(gt(foo, 13), lt(foo, 14), eq(bar, 4))` -> `eq(bar, 4)`
		// `or(gte(foo, 14), lt(foo, 14))` -> `<nothing>`
		const doesNotOverlapWithNonInclusiveRanges =
			!gtCondition.inclusive_ && !ltCondition.inclusive_ && comparison >= 0;
		const doesNotOverlapWithInclusiveRanges =
			(gtCondition.inclusive_ || ltCondition.inclusive_) && comparison > 0;

		// If there's no overlap, the range conditions have actual use and will be preserved
		if (
			doesNotOverlapWithInclusiveRanges ||
			doesNotOverlapWithNonInclusiveRanges
		) {
			newGtConditionMap.set(
				columnLikeId,
				newGtConditionsToConcatWith.concat(gtCondition),
			);
			newLtConditionMap.set(
				columnLikeId,
				newLtConditionsToConcatWith.concat(ltCondition),
			);
		}
	}

	return OrCondition.from(
		{ ...valueConditions_, gt: newGtConditionMap, lt: newLtConditionMap },
		nonValueConditions_,
	);
};

// `or(gt(foo, 10), eq(foo, 15))` -> `gt(foo, 10)`
// `or(lt(foo, 10), eq(foo, 15))` -> or(lt(foo, 10), eq(foo, 15))`
// `or(lt(foo, 20), eq(foo, 15))` -> `lt(foo, 20)`
const getNonRedundantEqualityConditions = (
	eqConditions: ReadonlyArray<EqualityCondition>,
	gtConditions: ReadonlyArray<GreaterThanCondition>,
	ltConditions: ReadonlyArray<LessThanCondition>,
): EqualityCondition[] =>
	eqConditions.filter((eqCondition) => {
		const doesGtConditionSatisfy = gtConditions.some((gtCondition) => {
			const comparison = compareSortableValues(
				gtCondition.value_,
				eqCondition.value_,
			);

			// `or(gt(foo, 10), eq(foo, 15))`
			return (
				comparison < 0 ||
				// `or(gte(foo, 15), eq(foo, 15))`
				(comparison === 0 && gtCondition.inclusive_)
			);
		});

		const doesLtConditionSatisfy = ltConditions.some((ltCondition) => {
			const comparison = compareSortableValues(
				ltCondition.value_,
				eqCondition.value_,
			);

			// `or(lt(foo, 20), eq(foo, 15))`
			return (
				comparison > 0 ||
				// `or(lte(foo, 15), eq(foo, 15))`
				(comparison === 0 && ltCondition.inclusive_)
			);
		});

		const isEqConditionRelevant = !(
			doesGtConditionSatisfy || doesLtConditionSatisfy
		);

		return isEqConditionRelevant;
	});

/**
	 * if there exists a `gt` / `gte` or `lt` / `lte` condition and an `eq` condition that **share the same comparison value**, combine them into a single `gte` or `lte` respectively.
	- i.e
		- `or(gt(foo, 10), eq(foo, 10))` -> `gte(foo, 10)`.
		- `or(gte(foo, 5), eq(foo, 5), lt(bar, 10))` -> `or(gte(foo, 5), lt(bar, 10))`
	 */
const mergePartiallyBoundRangeAndEqualityConditions = (
	eqConditions: ReadonlyArray<EqualityCondition>,
	gtConditions: ReadonlyArray<GreaterThanCondition>,
	ltConditions: ReadonlyArray<LessThanCondition>,
): [
	eq: EqualityCondition[],
	gt: GreaterThanCondition[],
	lt: LessThanCondition[],
] => {
	// For prevent redundant iterations, make a map
	const eqConditionMap = new Map<ConditionValueId, EqualityCondition>();

	for (const condition of eqConditions) {
		eqConditionMap.set(condition.valueId_, condition);
	}

	const mergedGtConditions: GreaterThanCondition[] = gtConditions.map(
		(gtCondition) => {
			const eqConditionWithSameValue = eqConditionMap.get(gtCondition.valueId_);

			if (!eqConditionWithSameValue) return gtCondition;

			// Since we're merging, get rid of the now redundant `eq` condition
			eqConditionMap.delete(gtCondition.valueId_);

			// use `gte`
			return new GreaterThanCondition(
				gtCondition.columnLike_,
				gtCondition.value_,
				true,
			);
		},
	);

	const mergedLtConditions: LessThanCondition[] = ltConditions.map(
		(ltCondition) => {
			const eqConditionWithSameValue = eqConditionMap.get(ltCondition.valueId_);

			if (!eqConditionWithSameValue) return ltCondition;

			// Since we're merging, get rid of the now redundant `eq` condition
			eqConditionMap.delete(ltCondition.valueId_);

			// use `lte`
			return new LessThanCondition(
				ltCondition.columnLike_,
				ltCondition.value_,
				true,
			);
		},
	);

	return [[...eqConditionMap.values()], mergedGtConditions, mergedLtConditions];
};

/**
 * if there exists a `gt` / `gte` or `lt` / `lte` condition and an `eq` condition that **share the same comparison value**, combine them into a single `gte` or `lte` respectively.
	- i.e
		- `or(gt(foo, 10), eq(foo, 10))` -> `gte(foo, 10)`.
		- `or(gte(foo, 5), eq(foo, 5), lt(bar, 10))` -> `or(gte(foo, 5), lt(bar, 10))`

	if there exists a `gt` / `gte` or `lt` / `lte` condition and any amount of `eq` conditions that affect the **same column** whose **comparison value is satisfied by the range**, remove the `eq`.
	- i.e
		- `or(gt(foo, 10), eq(foo, 15))` -> `gt(foo, 10)`.
		- `or(gte(foo, 5), eq(foo, 54), lt(bar, 10))` -> `or(gte(foo, 5), lt(bar, 10))`.
 */
const normalizeRangeAndEq = ({
	nonValueConditions_,
	valueConditions_,
}: OrCondition): OrCondition => {
	const { eq, gt, lt } = valueConditions_;

	const newEqConditions: EqConditonMap = new Map();
	const newGtConditions: GtConditonMap = new Map();
	const newLtConditions: LtConditonMap = new Map();

	for (const [columnLikeId, eqConditions] of eq) {
		const gtConditions = gt.get(columnLikeId) ?? [];
		const ltConditions = lt.get(columnLikeId) ?? [];

		const nonRedundantEqConditions = getNonRedundantEqualityConditions(
			eqConditions,
			gtConditions,
			ltConditions,
		);

		const [mergedEqConditions, mergedGtConditions, mergedLtConditions] =
			mergePartiallyBoundRangeAndEqualityConditions(
				nonRedundantEqConditions,
				gtConditions,
				ltConditions,
			);

		newEqConditions.set(columnLikeId, mergedEqConditions);
		newGtConditions.set(columnLikeId, mergedGtConditions);
		newLtConditions.set(columnLikeId, mergedLtConditions);
	}

	// Copy over `gt` and `lt` for columns that don't have `eq`
	for (const [columnLikeId, gtConditions] of gt) {
		if (!newGtConditions.has(columnLikeId))
			newGtConditions.set(columnLikeId, gtConditions);
	}
	for (const [columnLikeId, ltConditions] of lt) {
		if (!newLtConditions.has(columnLikeId))
			newLtConditions.set(columnLikeId, ltConditions);
	}

	return OrCondition.from(
		{
			...valueConditions_,
			eq: newEqConditions,
			gt: newGtConditions,
			lt: newLtConditions,
		},
		nonValueConditions_,
	);
};

/**
 * Combines all `eq`s and `inArray`s for the same column into a single `inArray`
 */
const combineEqAndInArray = ({
	nonValueConditions_,
	valueConditions_,
}: OrCondition): OrCondition => {
	const { eq, inArray } = valueConditions_;

	const combinedInArrayConditionMap = new Map<
		ColumnLikeId,
		InArrayCondition[]
	>();

	for (const columnLikeId of chainValueConditonMapKeys(eq, inArray)) {
		if (combinedInArrayConditionMap.has(columnLikeId)) continue;

		const eqConditions = eq.get(columnLikeId) ?? [];
		const inArrayConditions = inArray.get(columnLikeId) ?? [];

		const columnLike =
			inArrayConditions[0]?.columnLike_ ?? eqConditions[0]?.columnLike_;

		if (!columnLike) continue;

		const regularInArrayConditions: InArrayCondition[] = [];
		const negatedInArrayConditions: InArrayCondition[] = [];

		for (const inArrayCondition of inArrayConditions) {
			if (inArrayCondition.negated)
				negatedInArrayConditions.push(inArrayCondition);
			else regularInArrayConditions.push(inArrayCondition);
		}

		const allRegularComparisonValues = regularInArrayConditions
			.flatMap((condition) => condition.value_)
			.concat(eqConditions.map((condition) => condition.value_));
		const allNegatedComparisonValues = negatedInArrayConditions
			.flatMap((condition) => condition.value_)
			.concat(eqConditions.map((condition) => condition.value_));

		const combinedRegularInArrayCondition = new InArrayCondition(
			columnLike,
			// `regularInArrayConditions` guarantees at least one entry (its values feed this array)
			allRegularComparisonValues as unknown as AtLeastOne<AdapterSortableValue>,
			false,
		);
		const combinedNegatedInArrayCondition = new InArrayCondition(
			columnLike,
			// `negatedInArrayConditions` guarantees at least one entry
			allNegatedComparisonValues as unknown as AtLeastOne<AdapterSortableValue>,
			true,
		);

		combinedInArrayConditionMap.set(columnLikeId, [
			combinedRegularInArrayCondition,
			combinedNegatedInArrayCondition,
		]);
	}

	return OrCondition.from(
		{
			...valueConditions_,
			eq: new Map(),
			inArray: new Map([
				...inArray.entries(),
				...combinedInArrayConditionMap.entries(),
			]),
		},
		nonValueConditions_,
	);
};

/**
 *  if there exists a `gt` / `gte` or `lt` / `lte` condition and any amount of `inArray` conditions that affect the **same column** whose **comparison values are partially or completely satisfied by the range**, trim out the redundant values in the `inArray` conditions.
	- i.e
		- `or(gt(foo, 10), inArray(foo, [3, 5, 15]))` -> `or(gt(foo, 10), inArray(foo, [3, 5]))`.
		- `or(gte(foo, 5), inArray(foo, [3, 5, 15]), lt(bar, 10))` -> `or(gte(foo, 5), inArray(foo, []), lt(bar, 10))` or `or(gte(foo, 5), lt(bar, 10))`.
	- if the `inArray` condition has comparison values that exactly match that of another `gt` / `gte` or `lt` / `lte`, also trim them out and use `gte` / `lte` respectively.
		- i.e
			- `or(gt(foo, 5), inArray(bar, [2, 5, 10]), lt(bar, 10))` -> `or(gt(foo, 5), lte(bar, 10))`.
 */
const filterAwayRedundantInArrayValues = ({
	nonValueConditions_,
	valueConditions_,
}: OrCondition): OrCondition => {
	const { gt, inArray, lt } = valueConditions_;
	const newInArrayConditions = new Map<ColumnLikeId, InArrayCondition[]>();
	// Track columns whose exclusive gt/lt boundary was matched by an inArray
	// value, so we can upgrade those bounds to inclusive (gte/lte) below.
	const gtColumnsToUpgrade = new Set<ColumnLikeId>();
	const ltColumnsToUpgrade = new Set<ColumnLikeId>();

	// First pass: detect boundary-upgrade candidates. We need to see what
	// inArray values would still survive the trim with the (potentially)
	// upgraded bounds, otherwise we risk keeping redundant values.
	for (const [columnLikeId, inArrayConditions] of inArray) {
		const gtConditions = gt.get(columnLikeId) ?? [];
		const ltConditions = lt.get(columnLikeId) ?? [];

		const allInArrayValues = inArrayConditions.flatMap((c) =>
			c.negated ? [] : c.value_,
		);

		for (const inArrayValue of allInArrayValues) {
			for (const { value_: gtValue, inclusive_ } of gtConditions) {
				const comparison = compareSortableValues(gtValue, inArrayValue);
				if (comparison === 0 && !inclusive_)
					gtColumnsToUpgrade.add(columnLikeId);
			}
			for (const { value_: ltValue, inclusive_ } of ltConditions) {
				const comparison = compareSortableValues(ltValue, inArrayValue);
				if (comparison === 0 && !inclusive_)
					ltColumnsToUpgrade.add(columnLikeId);
			}
		}
	}

	// Build upgraded gt/lt conditions, then trim inArray against them.
	const upgradedGt: GtConditonMap = new Map();
	for (const [columnLikeId, gtConditions] of gt) {
		if (gtColumnsToUpgrade.has(columnLikeId)) {
			upgradedGt.set(
				columnLikeId,
				gtConditions.map(
					(gtCondition) =>
						new GreaterThanCondition(
							gtCondition.columnLike_,
							gtCondition.value_,
							true,
						),
				),
			);
		} else {
			upgradedGt.set(columnLikeId, gtConditions);
		}
	}
	const upgradedLt: LtConditonMap = new Map();
	for (const [columnLikeId, ltConditions] of lt) {
		if (ltColumnsToUpgrade.has(columnLikeId)) {
			upgradedLt.set(
				columnLikeId,
				ltConditions.map(
					(ltCondition) =>
						new LessThanCondition(
							ltCondition.columnLike_,
							ltCondition.value_,
							true,
						),
				),
			);
		} else {
			upgradedLt.set(columnLikeId, ltConditions);
		}
	}

	// Trim inArray values against the (possibly upgraded) ranges.
	for (const [columnLikeId, inArrayConditions] of inArray) {
		const gtConditions = upgradedGt.get(columnLikeId) ?? [];
		const ltConditions = upgradedLt.get(columnLikeId) ?? [];

		const regularInArrayConditions: InArrayCondition[] = [];
		const negatedInArrayConditions: InArrayCondition[] = []; // This will not be normalized

		for (const inArrayCondition of inArrayConditions) {
			if (inArrayCondition.negated)
				negatedInArrayConditions.push(inArrayCondition);
			else regularInArrayConditions.push(inArrayCondition);
		}

		const trimmedRegularInArrayConditions = regularInArrayConditions.map(
			({ columnLike_, value_: values }) => {
				const trimmedComparisonValues = values.filter((inArrayValue) => {
					const isCoveredByGtRange = gtConditions.some(
						({ value_: gtValue, inclusive_ }) => {
							const comparison = compareSortableValues(gtValue, inArrayValue);
							return (
								comparison < 0 ||
								// After the upgrade the bound may now be inclusive.
								(comparison === 0 && inclusive_)
							);
						},
					);

					const isCoveredByLtRange = ltConditions.some(
						({ value_: ltValue, inclusive_ }) => {
							const comparison = compareSortableValues(ltValue, inArrayValue);
							return comparison > 0 || (comparison === 0 && inclusive_);
						},
					);

					return !(isCoveredByGtRange || isCoveredByLtRange);
				});

				return new InArrayCondition(
					columnLike_,
					// The trimmed values come from splitting an existing non-empty inArray
					trimmedComparisonValues as unknown as AtLeastOne<AdapterSortableValue>,
				);
			},
		);

		newInArrayConditions.set(columnLikeId, trimmedRegularInArrayConditions);
	}

	return OrCondition.from(
		{
			...valueConditions_,
			gt: upgradedGt,
			inArray: newInArrayConditions,
			lt: upgradedLt,
		},
		nonValueConditions_,
	);
};

export const normalizeOrCondition = (
	orCondition: OrCondition,
): QueryCondition | undefined => {
	let normalizedOr = expandNestedConditions(orCondition);

	normalizedOr = deduplicateRanges(normalizedOr);

	normalizedOr = removeUselessRanges(normalizedOr);

	// `normalizeRangeAndEq` runs both before and after the inArray pipeline:
	//  - early run merges any user-written eq + range combinations
	//  - late run picks up eq values produced by `normalizeOtherRelevantConditions`
	//    collapsing single-value inArrays (e.g. `or(gt(foo, 5), inArray(bar, [2, 5, 10]), lt(bar, 10))`
	//    -> after the inArray pipeline `lt(bar, 10)` has been upgraded to `lte(bar, 10)` and
	//    `inArray(bar, [10])` has been collapsed to `eq(bar, 10)`; the late run then merges
	//    the eq into the lte).
	normalizedOr = normalizeRangeAndEq(normalizedOr);

	normalizedOr = combineEqAndInArray(normalizedOr);

	normalizedOr = filterAwayRedundantInArrayValues(normalizedOr);

	normalizedOr = normalizeOtherRelevantConditions(normalizedOr);

	normalizedOr = normalizeRangeAndEq(normalizedOr);

	const numberOfConditions = normalizedOr.conditions_.size;

	if (numberOfConditions > 1) return normalizedOr;

	if (numberOfConditions === 1)
		return normalizedOr.conditions_.values().next().value;
};
