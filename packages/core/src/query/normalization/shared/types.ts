import type { StorageAdapter } from "@repo/adapter/base";
import type {
	AndCondition,
	NotCondition,
	OrCondition,
	QueryCondition,
	QueryConditions,
} from "../../conditions/where";

type LogicalCondition = AndCondition | OrCondition;

export type LogicalComparisonConditionNormalizer<
	TCondition extends LogicalCondition,
> = (parent: TCondition, comparator: StorageAdapter["cmp"]) => TCondition;
