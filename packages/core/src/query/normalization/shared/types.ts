import type { StorageAdapter } from "@repo/adapter/base";
import type { AdapterKeyComparator } from "../../../../../adapter/shared/comparison";
import type { AndCondition, OrCondition } from "../../conditions/where";

type LogicalCondition = AndCondition | OrCondition;

export type LogicalComparisonConditionNormalizer<
	TCondition extends LogicalCondition,
> = (parent: TCondition, comparator: AdapterKeyComparator) => TCondition;
