import { DrizzlidbError } from "@/error";
import type { QueryCondition } from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeInArrayCondition } from "./inArray";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const _normalizeQuery = (query: QueryCondition): QueryCondition | undefined => {
	switch (query.type) {
		case "and":
			return normalizeAndCondition(query);
		case "or":
			return normalizeOrCondition(query);
		case "eq":
		case "gt":
		case "lt":
		case "range":
		case "like":
		case "isNull":
		case "custom":
		case "has":
		case "hasGt":
		case "hasLt":
		case "hasBetween":
			return query;
		case "inArray":
			return normalizeInArrayCondition(query);
		case "not":
			return normalizeNotCondition(query);
		default:
			throw DrizzlidbError.fromNever(query);
	}
};

export const normalizeQuery = (
	query: QueryCondition,
	passes = 2,
): QueryCondition | undefined => {
	let current: QueryCondition | undefined = query;

	for (let i = 0; i < passes; i++) {
		if (!current) return;
		current = _normalizeQuery(current);
	}

	return current;
};
