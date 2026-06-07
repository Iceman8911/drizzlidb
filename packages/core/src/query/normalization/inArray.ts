import type { StorageAdapter } from "@repo/adapter/base";
import type { AdapterValueDirectlyIndexable } from "@repo/adapter/shared";
import {
	EqualityCondition,
	InArrayCondition,
	type QueryCondition,
} from "../conditions/where";

const dedupeComparisonValues = (
	values: AdapterValueDirectlyIndexable[],
	comparator: StorageAdapter["cmp"],
): AdapterValueDirectlyIndexable[] => {
	const deduped: AdapterValueDirectlyIndexable[] = [];

	for (const val of values) {
		if (!deduped.some((dedupedVal) => comparator(val, dedupedVal) === 0))
			deduped.push(val);
	}

	return deduped;
};

// TODO: Add deduping and removal when empty comparison value array
export const normalizeInArrayCondition = (
	inArrayCondition: InArrayCondition,
	comparator: StorageAdapter["cmp"],
): QueryCondition | undefined => {
	const dedupedValues = dedupeComparisonValues(
		inArrayCondition.value,
		comparator,
	);

	const comparisonValueCount = dedupedValues.length;

	if (comparisonValueCount > 1)
		return new InArrayCondition(
			inArrayCondition.columnLike,
			dedupedValues,
			inArrayCondition.negated,
		);

	// A single comparison value is equivalent to `eq(<column>, <value>)`
	if (comparisonValueCount === 1)
		return new EqualityCondition(
			inArrayCondition.columnLike,
			// biome-ignore lint/style/noNonNullAssertion: <Check prevents it from being nullish>
			dedupedValues[0]!,
		);
};
