import type { StorageScanDirection } from "@/adapter/base";
import { DrizzlidbError } from "@/error";
import {
	AndCondition,
	OrCondition,
	type QueryCondition,
} from "@/query/conditions/where";
import { isArray } from "@/shared/util";
import { canSortingCriteriaBeDelegatedToIndexOrdering } from "../sorting";
import { createQueryPlan } from ".";
import { createFullScanPlan } from "./full-scan";
import {
	getSubPlanIndexSortOrder,
	type IndexScanSubPlan,
	type QueryIndexTarget,
	type QueryPlan,
	type QueryPlanCreationCtx,
	type QueryPlanCreator,
	type QuerySubPlan,
	type QuerySubPlans,
	type UnionOfRowsPlan,
	type UnionOfRowsSubPlan,
} from "./shared";

const areIndexTargetsEqual = (
	target1: QueryIndexTarget,
	target2: QueryIndexTarget,
): boolean => {
	if (target1.kind_ !== target2.kind_) return false;

	if (target1.keyPath_.length !== target2.keyPath_.length) return false;

	for (let i = 0; i < target1.keyPath_.length; i++) {
		if (target1.keyPath_[i] !== target2.keyPath_[i]) return false;
	}

	if (target1.kind_ === "secondary" && target2.kind_ === "secondary") {
		// Depending on just the names should be alright since that's what actually seperates
		if (target1.name_ !== target2.name_) return false;
	}

	return true;
};

/** All the original residuals should be combined into AND (if they're more than 1) and put alongisde the new residuals in OR */
const combineResidualFiltersWithIndexScan = (
	indexScan: IndexScanSubPlan,
	residualsToInclude: ReadonlyArray<QueryCondition> | undefined,
): IndexScanSubPlan => {
	if (!residualsToInclude?.length) return indexScan;

	const originalResiduals = indexScan.residual_;
	const orConditions: QueryCondition[] = [...residualsToInclude];

	if (originalResiduals?.length)
		orConditions.push(
			originalResiduals.length === 1
				? // biome-ignore lint/style/noNonNullAssertion: <Bounded by check>
					originalResiduals[0]!
				: new AndCondition(originalResiduals),
		);
	// Residual-free scans like not(isNull()) match every row in the index so we just return them as is
	else return indexScan;

	return { ...indexScan, residual_: [new OrCondition(orConditions)] };
};

type ConditionAndSubPlan = readonly [QueryCondition, QuerySubPlan];
type ConditionsAndSubPlans = ReadonlyArray<ConditionAndSubPlan>;

type ConditionAndIndexScanPlan = readonly [QueryCondition, IndexScanSubPlan];
type ConditionsAndIndexScanPlans = ReadonlyArray<ConditionAndIndexScanPlan>;

/* combine index-scans with the same target */
const deduplicateIndexScans = (
	indexScans: ConditionsAndIndexScanPlans,
): ConditionsAndIndexScanPlans => {
	const mergedScans: ConditionAndIndexScanPlan[] = [];
	const scanIndexesToSkip = new Set<number>();

	for (let i = 0; i < indexScans.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const [indexScanCondition, indexScanPlan] = indexScans[i]!;
		if (scanIndexesToSkip.has(i)) continue;

		// When index scans share the same target, absorb the other one's source condition and add it to the residual filter of the first
		const absorbedIndexScanConditions: QueryCondition[] = [];

		for (let j = 0; j < indexScans.length; j++) {
			// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
			const [otherIndexScanCondition, otherIndexScanPlan] = indexScans[j]!;
			if (
				scanIndexesToSkip.has(j) ||
				// No point in comparing the same index-scan plans
				i === j
			)
				continue;

			if (
				areIndexTargetsEqual(indexScanPlan.target_, otherIndexScanPlan.target_)
			) {
				scanIndexesToSkip.add(j);
				absorbedIndexScanConditions.push(otherIndexScanCondition);
			}
		}

		mergedScans.push([
			indexScanCondition,
			combineResidualFiltersWithIndexScan(
				indexScanPlan,
				absorbedIndexScanConditions,
			),
		]);
	}

	return mergedScans;
};

/** Optimisation for index scan sub-plans.
 *
 * If an index-scan plan is found on a given index target, every other point/prefix/range/index lookup/scan can be merged into the scan by augmenting the residual filtering. This saves work since the entire index will be iterated at most once.
 */
const combineIndexScanSubPlans = (
	conditionsAndSubPlans: ConditionsAndSubPlans,
): ConditionsAndSubPlans => {
	const [originalIndexScanPlans, otherSubPlans]: [
		ConditionsAndIndexScanPlans,
		ConditionsAndSubPlans,
	] = conditionsAndSubPlans.reduce<
		[ConditionAndIndexScanPlan[], ConditionAndSubPlan[]]
	>(
		(conditionsAndIndexScanPlans, [condition, subPlan]) => {
			if (subPlan.type_ === "index-scan")
				conditionsAndIndexScanPlans[0].push([condition, subPlan]);
			else conditionsAndIndexScanPlans[1].push([condition, subPlan]);

			return conditionsAndIndexScanPlans;
		},
		[[], []],
	);

	// no index-scans so dont bother going further
	if (originalIndexScanPlans.length === 0) return conditionsAndSubPlans;

	const deduplicatedIndexScans = deduplicateIndexScans(originalIndexScanPlans);

	const otherSubPlanIndexesToSkip = new Set<number>();
	const modifiedIndexScanPlans: ConditionAndIndexScanPlan[] = [];

	for (const [indexScanCondition, indexScanPlan] of deduplicatedIndexScans) {
		// Collect the conditions linked to absorbed probes and scans
		const filterConditions: QueryCondition[] = [];

		for (let i = 0; i < otherSubPlans.length; i++) {
			if (otherSubPlanIndexesToSkip.has(i)) continue;

			// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
			const [otherCondition, otherSubPlan] = otherSubPlans[i]!;

			switch (otherSubPlan.type_) {
				case "point-lookup":
				case "prefix-lookup":
				case "range-query":
				case "index-scan":
					if (
						areIndexTargetsEqual(otherSubPlan.target_, indexScanPlan.target_)
					) {
						otherSubPlanIndexesToSkip.add(i);
						filterConditions.push(otherCondition);
					}
					break;
				case "union-of-rows":
				case "intersection-of-rows":
				case "diff-of-rows":
					break;
				default:
					throw DrizzlidbError.fromNever(otherSubPlan);
			}
		}

		modifiedIndexScanPlans.push([
			indexScanCondition,
			combineResidualFiltersWithIndexScan(indexScanPlan, filterConditions),
		]);
	}

	return [
		...modifiedIndexScanPlans,
		// Only include non-absorbed plans in the result
		...otherSubPlans.filter((_, i) => !otherSubPlanIndexesToSkip.has(i)),
	];
};

/** Only unions without residual filtering can be flattened */
const tryFlattenUnionOfRowsPlan = (
	plan: UnionOfRowsPlan | UnionOfRowsSubPlan,
): UnionOfRowsPlan | UnionOfRowsSubPlan | QuerySubPlans =>
	plan.residual_?.length
		? plan
		: plan.plans_.flatMap((subPlan) =>
				subPlan.type_ === "union-of-rows"
					? tryFlattenUnionOfRowsPlan(subPlan)
					: subPlan,
			);

/** @returns `undefined` if a sub condition evaluates to a full scan, else an array of flattened sub plans */
const getSubPlansFromSubConditions = (
	conditions: Iterable<QueryCondition>,
	parentPlanCtx: QueryPlanCreationCtx<QueryCondition>,
):
	| {
			firstSeenIndexOrder_: StorageScanDirection | undefined;
			conditionsAndPlans_: ConditionsAndSubPlans;
			/** If `true`, the sorting order couldn't be delegated in the same direction for all sub-plans, so explicit in-memory sorting is required */
			shouldSortUnion_: boolean;
	  }
	| undefined => {
	const conditionsAndPlans: ConditionAndSubPlan[] = [];

	let hasSeenDifferentIndexOrder = false;
	let firstSeenIndexOrder: StorageScanDirection | undefined;

	for (const condition of conditions) {
		const plan = createQueryPlan({
			...parentPlanCtx,
			query_: condition,
		});

		const planSortCriteria = plan.sort_;
		const canPlanSortingBeDelegatedToIndex =
			canSortingCriteriaBeDelegatedToIndexOrdering(planSortCriteria);

		if (!firstSeenIndexOrder) {
			if (canPlanSortingBeDelegatedToIndex)
				firstSeenIndexOrder = planSortCriteria;
			else hasSeenDifferentIndexOrder = true;
		} else if (
			!canPlanSortingBeDelegatedToIndex ||
			firstSeenIndexOrder !== planSortCriteria
		) {
			hasSeenDifferentIndexOrder = true;
		}

		switch (plan.type_) {
			case "point-lookup":
			case "prefix-lookup":
			case "range-query":
			case "index-scan":
				conditionsAndPlans.push([
					condition,
					{
						...plan,
						dir_: getSubPlanIndexSortOrder(planSortCriteria),
					},
				]);
				break;
			case "union-of-rows": {
				const possiblyFlattenedPlans = tryFlattenUnionOfRowsPlan(plan);

				if (isArray(possiblyFlattenedPlans)) {
					possiblyFlattenedPlans.forEach((flattenedPlan) => {
						switch (flattenedPlan.type_) {
							case "point-lookup":
							case "prefix-lookup":
							case "range-query":
							case "index-scan":
								conditionsAndPlans.push([
									condition,
									{
										...flattenedPlan,
										dir_: getSubPlanIndexSortOrder(planSortCriteria),
									},
								]);
								break;
							case "union-of-rows":
							case "intersection-of-rows":
							case "diff-of-rows":
								conditionsAndPlans.push([condition, flattenedPlan]);
								break;
							default:
								throw DrizzlidbError.fromNever(flattenedPlan);
						}
					});
				} else conditionsAndPlans.push([condition, plan]);

				break;
			}
			case "diff-of-rows":
			case "intersection-of-rows":
				conditionsAndPlans.push([condition, plan]);
				break;
			case "full-scan":
				return;

			default:
				throw DrizzlidbError.fromNever(plan);
		}
	}

	return {
		conditionsAndPlans_: combineIndexScanSubPlans(conditionsAndPlans),
		firstSeenIndexOrder_: firstSeenIndexOrder,
		shouldSortUnion_: hasSeenDifferentIndexOrder,
	};
};

export const createQueryPlanFromOrCondition: QueryPlanCreator<
	OrCondition,
	QueryPlan
> = (ctx) => {
	const subPlanResult = getSubPlansFromSubConditions(
		ctx.query_.conditions_.values(),
		ctx,
	);

	if (!subPlanResult) return createFullScanPlan(ctx);

	const { firstSeenIndexOrder_, shouldSortUnion_, conditionsAndPlans_ } =
		subPlanResult;
	const { highRowCost_, orderBy_ } = ctx;
	const sort_ = (shouldSortUnion_ ? orderBy_ : firstSeenIndexOrder_) ?? "next";

	const [firstConditionAndPlan] = conditionsAndPlans_;

	// If only a single plan remains, just return it, rather than using union-of-rows
	if (firstConditionAndPlan && conditionsAndPlans_.length === 1)
		return { ...firstConditionAndPlan[1], sort_ };

	return {
		// It's rather difficult to tell if they're disjoint, so just dedupe for safety
		dedupe_: true,
		keysFirst_: highRowCost_,
		plans_: conditionsAndPlans_.map((val) => val[1]),
		sort_,
		type_: "union-of-rows",
	};
};
