import {
	type AdapterSortableValue,
	compareSortableValues,
} from "@/adapter/shared";
import type { AtLeastOne } from "@/shared/types/util";
import {
	EqualityCondition,
	InArrayCondition,
	NotCondition,
} from "../conditions/where";

const dedupeAndSortComparisonValues = (
	values: AtLeastOne<AdapterSortableValue>,
): AtLeastOne<AdapterSortableValue> => {
	const deduped: AdapterSortableValue[] = [];

	for (const val of values) {
		if (
			!deduped.some(
				(dedupedVal) => compareSortableValues(val, dedupedVal) === 0,
			)
		)
			deduped.push(val);
	}

	// Sort in ascending order so the smallest and largest are leftmost and rightmost respectively
	return deduped.sort(compareSortableValues) as never;
};

/**
 * Dedupes and sorts comaprison values in ascending order.
 *
 * If only one comparison value exists, it's converted to an equality condition or similar
 */
export const normalizeInArrayCondition = (
	inArrayCondition: InArrayCondition,
): InArrayCondition | EqualityCondition | NotCondition | undefined => {
	const dedupedAndSortedValues = dedupeAndSortComparisonValues(
		inArrayCondition.value_,
	);

	const comparisonValueCount = dedupedAndSortedValues.length;

	if (comparisonValueCount > 1)
		return new InArrayCondition(
			inArrayCondition.columnLike_,
			dedupedAndSortedValues,
			inArrayCondition.negated,
		);

	// A single comparison value is equivalent to `eq(<column>, <value>)`
	if (comparisonValueCount === 1) {
		const eq = new EqualityCondition(
			inArrayCondition.columnLike_,
			dedupedAndSortedValues[0],
		);

		return inArrayCondition.negated ? new NotCondition(eq) : eq;
	}
};
