import type { QueryCondition, QueryConditions } from "../../conditions/where";

export const deduplicateRedundantConditions = (
	conditions: QueryConditions,
): QueryConditions => {
	const map = new Map<string, QueryCondition>();

	for (const condition of conditions) {
		if (!map.has(condition.id)) map.set(condition.id, condition);
	}

	return [...map.values()];
};
