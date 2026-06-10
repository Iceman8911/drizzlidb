import type { AndCondition, OrCondition } from "../../conditions/where";

type LogicalCondition = AndCondition | OrCondition;

export type LogicalComparisonConditionNormalizer<
	TCondition extends LogicalCondition,
> = (parent: TCondition) => TCondition;
