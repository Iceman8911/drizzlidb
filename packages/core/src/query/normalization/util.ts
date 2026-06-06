import type { StorageAdapter } from "@repo/adapter/base";
import type { QueryCondition, QueryConditions } from "../conditions/where";

export type QueryNormalizerFunction = (
	conditions: QueryConditions,
	comparator: StorageAdapter["cmp"],
) => QueryConditions;

export const deduplicateEqualConditions = (
	conditions: QueryConditions,
): QueryConditions => {
	const map = new Map<string, QueryCondition>();

	for (const condition of conditions) {
		if (!map.has(condition.id)) map.set(condition.id, condition);
	}

	return [...map.values()];
};
