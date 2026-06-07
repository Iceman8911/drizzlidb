import type { StorageAdapter } from "@repo/adapter/base";
import type { QueryConditions } from "../../conditions/where";

export type QueryNormalizerFunction = (
	conditions: QueryConditions,
	comparator: StorageAdapter["cmp"],
) => QueryConditions;
