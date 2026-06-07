import type { StorageAdapter } from "@repo/adapter/base";
import type { QueryCondition } from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeInArrayCondition } from "./inArray";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

export const normalizeQuery = (
	query: QueryCondition,
	comparator: StorageAdapter["cmp"],
): QueryCondition | undefined => {
	switch (query.type) {
		case "and":
			return normalizeAndCondition(query, comparator);
		case "or":
			return normalizeOrCondition(query, comparator);
		case "eq":
		case "gt":
		case "lt":
		case "range":
		case "like":
			return query;
		case "inArray":
			return normalizeInArrayCondition(query, comparator);
		case "not":
			return normalizeNotCondition(query);
	}
};
