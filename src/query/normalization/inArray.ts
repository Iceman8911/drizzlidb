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

	return deduped as never;
};

// TODO: Add deduping and removal when empty comparison value array
export const normalizeInArrayCondition = (
	inArrayCondition: InArrayCondition,
): InArrayCondition | EqualityCondition | NotCondition | undefined => {
	const dedupedValues = dedupeAndSortComparisonValues(inArrayCondition.value_);

	const comparisonValueCount = dedupedValues.length;

	if (comparisonValueCount > 1)
		return new InArrayCondition(
			inArrayCondition.columnLike_,
			dedupedValues,
			inArrayCondition.negated,
		);

	// A single comparison value is equivalent to `eq(<column>, <value>)`
	if (comparisonValueCount === 1) {
		const eq = new EqualityCondition(
			inArrayCondition.columnLike_,
			// biome-ignore lint/style/noNonNullAssertion: <Check prevents it from being nullish>
			dedupedValues[0]!,
		);

		return inArrayCondition.negated ? new NotCondition(eq) : eq;
	}
};
