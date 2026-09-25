import type {
	StorageKeyPath,
	StorageKeyRange,
	StorageScanDirection,
} from "@/adapter/base";
import type { AdapterValidKey } from "@/adapter/shared";
import {
	getFullKeyPathFromColumnLike,
	getTableFromColumnLike,
} from "@/column/base";
import { DrizzlidbError } from "@/error";
import { ColumnCostEnum } from "@/shared/column";
import type { AtLeastOne } from "@/shared/types/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	type IdxName,
	isIndexPossiblyUnique,
} from "@/table/index-builder";
import type { OrderByCondition } from "../conditions/order-by";
import type {
	AndCondition,
	EqualityCondition,
	GreaterThanCondition,
	HasBetweenCondition,
	HasCondition,
	HasGreaterThanCondition,
	HasLessThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	LogicalComparisonCondition,
	OrCondition,
	QueryCondition,
	RangeCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import {
	getBestIndexForAndCondition,
	getBestIndexForValueComparisonCondition,
} from "./best-index";
import { getQueryDirectionOrOrderingIfIndexSatisfiesSorting } from "./sorting";

interface PrimaryKeyIndexTarget {
	readonly keyPath_: StorageKeyPath;
	readonly kind_: "primary";
}

interface SecondaryKeyIndexTarget {
	readonly keyPath_: StorageKeyPath;
	readonly kind_: "secondary";
	readonly multiEntry_?: boolean;
	readonly name_: IdxName;
	readonly unique_?: boolean;
}

type IndexTarget = PrimaryKeyIndexTarget | SecondaryKeyIndexTarget;

const getFullKeyPathFromIndex = (index: AnyIdxBuilderResult): StorageKeyPath =>
	index.columnLikes.map(getFullKeyPathFromColumnLike) as never;

const convertIndexToIndexTarget = (index: AnyIdxBuilderResult): IndexTarget => {
	const keyPath_ = getFullKeyPathFromIndex(index);

	switch (index.type) {
		case IdxBuilderTypeEnum.PK:
			return {
				keyPath_,
				kind_: "primary",
			};
		case IdxBuilderTypeEnum.Idx:
			return {
				keyPath_,
				kind_: "secondary",
				name_: index.name,
			};
		case IdxBuilderTypeEnum.Uniq:
			return {
				keyPath_,
				kind_: "secondary",
				name_: index.name,
				unique_: true,
			};
		case IdxBuilderTypeEnum.MultiEntry:
			return {
				keyPath_,
				kind_: "secondary",
				multiEntry_: true,
				name_: index.name,
				unique_: index.isUnique,
			};
	}
};

interface LimitAndOffset {
	/**
	 * The maximum amount of results to return
	 */
	readonly limit_?: number;

	/** How many matched results to skip */
	readonly offset_?: number;
}

type SortingConditions = AtLeastOne<OrderByCondition>;

interface GeneralPlanProps extends LimitAndOffset {
	/**
	 * If `undefined`, further sorting is not required, else consumers must eventually sort the results.
	 */
	readonly orderBy_?: SortingConditions;
}

interface DirectionablePlanProps {
	/** Set when the query's key order directly satisfies orderBy (desc ⇒ "prev"), so we get sorting for free directly from the query.
	 *
	 * @default "next"
	 */
	readonly direction_?: StorageScanDirection;
}

interface IndexPlanProps extends DirectionablePlanProps {
	readonly target_: IndexTarget;
}

interface PointLookupPlanBase {
	readonly key_: AdapterValidKey;
	readonly type_: "point-lookup";
}

/**
 * Exact point-lookups that resolve to a single result
 */
interface PointLookupPlan
	extends PointLookupPlanBase,
		GeneralPlanProps,
		Omit<IndexPlanProps, "residual_"> {}

interface RangeLookupPlanBase {
	/** If `undefined`, the whole index is scanned, else the index is queried directly */
	readonly range_?: StorageKeyRange;
	/** Since these conditions couldn't be applied onto the query, they need to be filtered against the results */
	readonly residual_?: ReadonlyArray<QueryCondition>;
	readonly type_: "range-query";
}

/**
 * Bounded queries between an optional range
 */
interface RangeLookupPlan
	extends RangeLookupPlanBase,
		GeneralPlanProps,
		IndexPlanProps {}

interface CombinationOfRowsPlanBase {
	/**
	 * If `true`, plan execution results are deduped, else they are assumed to not need deduping (i.e it can be proved before execution that all plan execution results would be disjoint)
	 */
	readonly dedupe_?: boolean;
	/**
	 * If `true`, the matched primary keys are fetched first and combined (AND deduped), before fetching the actual rows, if need be. Deduping is always carried out if this is true.
	 */
	readonly keysFirst_?: boolean;
	readonly plans_: SubPlans;
}

interface IntersectionOfRowsPlanBase extends CombinationOfRowsPlanBase {
	readonly dedupe_: true;
	/**
	 * An intersection on the keys, then fetching the rows for the intersection, is usually more efficient, especially for larger results
	 */
	readonly keysFirst_: true;
	readonly type_: "intersection-of-rows";
}

/**
 * When the shared results of multiple sub-plan executions are required.
 */
interface IntersectionOfRowsPlan
	extends IntersectionOfRowsPlanBase,
		GeneralPlanProps {}

interface DifferenceOfRowsPlanBase extends CombinationOfRowsPlanBase {
	readonly dedupe_: true;
	readonly type_: "diff-of-rows";
}

/**
 * Mostly for isNull() cases
 */
interface DifferenceOfRowsPlan
	extends DifferenceOfRowsPlanBase,
		GeneralPlanProps {}

/** Plans that can be nested within others */
type SubPlans = ReadonlyArray<
	| (PointLookupPlanBase & IndexPlanProps)
	| (RangeLookupPlanBase & IndexPlanProps)
	| IntersectionOfRowsPlanBase
	| DifferenceOfRowsPlanBase
>;

/**
 * When the union of multiple plan execution results is required.
 */
interface UnionOfRowsPlan extends CombinationOfRowsPlanBase, GeneralPlanProps {
	readonly type_: "union-of-rows";
}

/**
 * Full scan against the entire table.
 *
 * Worst case scenario for performance.
 */
interface FullScanPlan extends GeneralPlanProps, DirectionablePlanProps {
	readonly query_: QueryCondition;
	readonly type_: "full-scan";
}

export type QueryPlan =
	| PointLookupPlan
	| RangeLookupPlan
	| IntersectionOfRowsPlan
	| DifferenceOfRowsPlan
	| UnionOfRowsPlan
	| FullScanPlan;

/**
 * To get a rough guess about if we're better off prefetching and working on primary keys before fetching the results from said keys
 *
 * Only significant for plans with sub plans
 */
const mightMaterializedRowsBeVeryCostly = (
	rowCost: number,
	offset = 0,
	limit?: number,
): boolean => {
	const THRESHOLD_FOR_EXPENSIVE_ROW_MATERIALIZATION = {
		[ColumnCostEnum.None]: Infinity,
		[ColumnCostEnum.Cheap]: 5000,
		[ColumnCostEnum.Average]: 1000,
		[ColumnCostEnum.Costly]: 250,
		[ColumnCostEnum.VeryCostly]: 50,
	} as const satisfies Record<ColumnCostEnum, number>;
};

interface CreateQueryPlanContext<TQueryCondition extends QueryCondition>
	extends LimitAndOffset {
	/** If `true`, the planner will prioritize plans that avoid row-materialization the most */
	readonly highRowCost?: boolean;
	readonly orderBy_?: SortingConditions;
	readonly query_: TQueryCondition;
}

type QueryPlanCreator<
	TCondition extends QueryCondition,
	TPlan extends QueryPlan,
> = (ctx: CreateQueryPlanContext<TCondition>) => TPlan;

const createFullScanPlan: QueryPlanCreator<QueryCondition, FullScanPlan> = ({
	orderBy_,
	query_,
	limit_,
	offset_,
}) => {
	// Full scans are always done on the table level, so we use the table primary key
	const directionOrOrdering = orderBy_
		? getQueryDirectionOrOrderingIfIndexSatisfiesSorting(
				orderBy_,
				getTableFromColumnLike(orderBy_[0].columnLike).pk,
			)
		: {};

	return {
		...directionOrOrdering,
		limit_,
		offset_,
		query_,
		type_: "full-scan",
	};
};

/** Soley to reduce repetition */
const getSharedPlanContextForValueComparisonCondition = ({
	query_,
	orderBy_,
	...limitAndOffset
}: CreateQueryPlanContext<ValueComparisonCondition>) => {
	const bestIndex = getBestIndexForValueComparisonCondition(query_, orderBy_);

	if (!bestIndex)
		return [
			null,
			createFullScanPlan({ ...limitAndOffset, orderBy_, query_ }),
		] as const;

	const directionOrOrdering =
		getQueryDirectionOrOrderingIfIndexSatisfiesSorting(
			orderBy_,
			bestIndex.index_,
		);

	return [{ ...directionOrOrdering, ...bestIndex }, null] as const;
};

/**
 * - `PointLookupPlan` -> if the condition can directly query a unique index
 *
 * - `RangeLookupPlan` -> if the condition can directly query a non-unique index or must scan on a less-useful index
 *
 * - `FullScanPlan` -> if the condition cannot use any index
 */
const createQueryPlanFromEqualityCondition: QueryPlanCreator<
	EqualityCondition,
	PointLookupPlan | RangeLookupPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	const { index_, mustScan_, ...directionOrOrdering } = sharedCtx;

	// Must use a range since the index isn't good enough for direct querying
	return {
		...limitAndOffset,
		...directionOrOrdering,
		target_: convertIndexToIndexTarget(index_),
		...(mustScan_
			? // Non-queryable indexes must be scanned and filtered
				{ residual_: [query_], type_: "range-query" }
			: isIndexPossiblyUnique(index_)
				? // We can guarantee at most 1 result due to the uniqueness
					{
						key_: query_.queryKey_,
						type_: "point-lookup",
					}
				: // Non-unique indexes may have multiple matching rows
					{ range_: { only: query_.queryKey_ }, type_: "range-query" }),
	};
};

type RangeishCondition =
	| GreaterThanCondition
	| LessThanCondition
	| RangeCondition;

const convertRangeishConditionToKeyRange = (
	query: RangeishCondition,
): StorageKeyRange => {
	switch (query.type) {
		case "gt":
		case "lt":
			return {
				[query.type]: {
					key: query.queryKey_,
					open: !query.inclusive_,
				},
			};
		case "range": {
			const { max_, min_ } = query;

			return {
				gt: { key: min_.queryKey_, open: !min_.inclusive_ },
				lt: { key: max_.queryKey_, open: !max_.inclusive_ },
			};
		}
	}
};

/**
 * - `RangeLookupPlan` -> if the condition can directly query an index or must scan on a less-useful index
 *
 * - `FullScanPlan` -> if the condition cannot use any index
 *
 */
const createQueryPlanFromRangeishCondition: QueryPlanCreator<
	RangeishCondition,
	RangeLookupPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	const { index_, mustScan_, ...directionOrOrdering } = sharedCtx;

	return {
		...limitAndOffset,
		...directionOrOrdering,
		target_: convertIndexToIndexTarget(index_),
		type_: "range-query",
		...(mustScan_
			? { residual_: [query_] }
			: {
					range_: convertRangeishConditionToKeyRange(query_),
				}),
	};
};

/**
 * - `RangeLookupPlan` -> if the condition cannot use a unique index, but can use a non-unique index and has too many comparison values, or must use a less-useful index
 *
 * - `UnionOfRowsPlan` -> if the condition can use a unique index or can use a non-unique index whilst having fewer comparison values than a threshold
 *
 * - `FullScanPlan` -> if the condition cannot use any index
 */
const createQueryPlanFromInArrayCondition: QueryPlanCreator<
	InArrayCondition,
	RangeLookupPlan | UnionOfRowsPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	const { index_, mustScan_, ...directionOrOrdering } = sharedCtx;

	const indexTarget = convertIndexToIndexTarget(index_);

	if (mustScan_)
		return {
			...limitAndOffset,
			...directionOrOrdering,
			residual_: [query_],
			target_: indexTarget,
			type_: "range-query",
		};

	const { queryKey_ } = query_;

	const isIndexUnique = isIndexPossiblyUnique(index_);

	const MAX_QUERY_KEY_COUNT_FOR_NON_UNIQUE_INDEX_FOR_UNION_OF_ROWS = 32;

	const isUnionOfRowsLikelyBetter =
		isIndexUnique ||
		queryKey_.length <=
			MAX_QUERY_KEY_COUNT_FOR_NON_UNIQUE_INDEX_FOR_UNION_OF_ROWS;

	if (isUnionOfRowsLikelyBetter) {
		const { direction_, orderBy_ } = directionOrOrdering;

		return {
			...limitAndOffset,
			// Unique index results won't need deduping
			dedupe_: !isIndexUnique,
			orderBy_,
			// Create a sub plan for every comparison value.
			plans_: queryKey_.map((key) => ({
				direction_,
				target_: indexTarget,
				...(isIndexUnique
					? // Unique indexes get point-lookup since they have at most 1 result
						{ key_: key, type_: "point-lookup" }
					: // Non-unique ones warrant a range scan so nothing will be missed
						{
							range_: { only: key },
							type_: "range-query",
						}),
			})),
			type_: "union-of-rows",
		};
	}

	// not worth multiple queries so do a single bounded range query on the index; bound by the lowest and highest values in the comparison. Then we filter the results. This should be more performant than scanning through the entire index
	// it is assumed that the comparison values have been normalized, which sorts the comparison values in ascending order.
	const lowestComparisonValue = queryKey_[0];
	// biome-ignore lint/style/noNonNullAssertion: <This will always be defined>
	const highestComparisonValue = queryKey_[queryKey_.length - 1]!;

	return {
		...limitAndOffset,
		...directionOrOrdering,
		range_: {
			gt: { key: lowestComparisonValue, open: false },
			lt: { key: highestComparisonValue, open: false },
		},
		residual_: [query_],
		target_: indexTarget,
		type_: "range-query",
	};
};

type HasishCondition =
	| HasCondition
	| HasBetweenCondition
	| HasLessThanCondition
	| HasGreaterThanCondition;

const convertHasishConditionToKeyRange = (
	query: HasishCondition,
): StorageKeyRange => {
	switch (query.type) {
		case "has":
			return { only: query.queryKey_ };
		case "hasBetween": {
			const { max_, min_ } = query;

			return {
				gt: { key: min_.queryKey_, open: !min_.inclusive_ },
				lt: { key: max_.queryKey_, open: !max_.inclusive_ },
			};
		}
		case "hasGt":
			return { gt: { key: query.queryKey_, open: !query.inclusive_ } };
		case "hasLt":
			return { lt: { key: query.queryKey_, open: !query.inclusive_ } };
	}
};

/**
 * - `RangeLookupPlan` -> if the condition can use a multi-entry index
 *
 * - `FullScanPlan`  -> if the condition cannot use any multi-entry index
 */
const createQueryPlanFromHasishCondition: QueryPlanCreator<
	HasishCondition,
	RangeLookupPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	// `has*` conditions can only use multientry indexes which are never comopiste, so `mustScan` is meaningless here
	const { index_, ...directionOrOrdering } = sharedCtx;

	return {
		...limitAndOffset,
		...directionOrOrdering,
		range_: convertHasishConditionToKeyRange(query_),
		target_: convertIndexToIndexTarget(index_),
		type_: "range-query",
	};
};

/**
 * - `RangeLookupPlan` -> if the condition is negated and can use an index
 *
 * - `DifferenceOfRowsPlan` -> if the condition is not negated but can use an index. The intersection is carried over over the table's and index's keys
 *
 * - `FullScanPlan` -> if the condition cannot use any index
 */
const createQueryPlanFromIsNullCondition: QueryPlanCreator<
	IsNullCondition,
	RangeLookupPlan | DifferenceOfRowsPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	const { index_, mustScan_, ...directionOrOrdering } = sharedCtx;
	const indexTarget = convertIndexToIndexTarget(index_);

	return {
		...limitAndOffset,
		...directionOrOrdering,
		...(query_.negated
			? // `notIsNull()` simply targets the entire index in idb land
				{ target_: indexTarget, type_: "range-query" }
			: // `isNull()` can work with the difference of keys of the whole table and the available index, and then fetching the results of those
				{
					dedupe_: true,
					keysFirst_: true,
					plans_: [
						{
							direction_: directionOrOrdering.direction_,
							// Table primary key
							target_: convertIndexToIndexTarget(
								getTableFromColumnLike(query_.columnLike_).pk,
							),
							type_: "range-query",
						},
						{
							direction_: directionOrOrdering.direction_,
							target_: indexTarget,
							type_: "range-query",
						},
					],
					type_: "diff-of-rows",
				}),
	};
};

const createQueryPlanFromLikeCondition: QueryPlanCreator<
	LikeCondition,
	RangeLookupPlan | FullScanPlan
> = (ctx) => {
	const [sharedCtx, backupFullScanPlan] =
		getSharedPlanContextForValueComparisonCondition(ctx);

	if (backupFullScanPlan) return backupFullScanPlan;

	const { query_, ...limitAndOffset } = ctx;
	const { index_, mustScan_, ...directionOrOrdering } = sharedCtx;

	// Since like conditions are regexes we have to scan the index
	return {
		...limitAndOffset,
		...directionOrOrdering,
		residual_: [query_],
		target_: convertIndexToIndexTarget(index_),
		type_: "range-query",
	};
};

const getRowCostForValueComparisonCondition = (
	condition: ValueComparisonCondition,
): number => getTableFromColumnLike(condition.columnLike_)["~cost"];

const getRowCostForLogicalComparisonCondition = (
	condition: LogicalComparisonCondition,
): number => {
	let cost = ColumnCostEnum.None;
	let conditionLength = 0;

	for (const [_, subCondition] of condition.conditions_) {
		conditionLength++;

		switch (subCondition.type) {
			case "eq":
			case "gt":
			case "lt":
			case "inArray":
			case "like":
			case "range":
			case "isNull":
			case "custom":
			case "has":
			case "hasBetween":
			case "hasGt":
			case "hasLt":
				cost += getRowCostForValueComparisonCondition(subCondition);
				break;
			case "and":
			case "or":
				cost += getRowCostForLogicalComparisonCondition(subCondition);
				break;
			// This shouldn't happen
			case "not":
				break;
		}
	}

	return cost / conditionLength;
};

const createPlansForSubConditionsInOrCondition = (
	conditions: Iterable<QueryCondition>,
):
	| { type_: "sub-plans"; rowCost_: number; plans_: SubPlans }
	| { type_: "full-scan" } => {
	const subPlans: [...SubPlans] = [];
	let totalRowCost_ = ColumnCostEnum.None;
	let conditionLength = 0;

	for (const query_ of conditions) {
		conditionLength++;

		let subPlan: QueryPlan;

		switch (query_.type) {
			case "eq":
				subPlan = createQueryPlanFromEqualityCondition({ query_ });
				totalRowCost_ += getRowCostForValueComparisonCondition(query_);
				break;
			case "gt":
			case "lt":
			case "range":
				subPlan = createQueryPlanFromRangeishCondition({ query_ });
				totalRowCost_ += getRowCostForValueComparisonCondition(query_);
				break;
			case "inArray":
				subPlan = createQueryPlanFromInArrayCondition({ query_ });
				totalRowCost_ += getRowCostForValueComparisonCondition(query_);
				break;
			case "has":
			case "hasBetween":
			case "hasGt":
			case "hasLt":
				subPlan = createQueryPlanFromHasishCondition({ query_ });
				totalRowCost_ += getRowCostForValueComparisonCondition(query_);
				break;
			case "isNull":
				subPlan = createQueryPlanFromIsNullCondition({ query_ });
				totalRowCost_ += getRowCostForValueComparisonCondition(query_);
				break;
			case "and":
				subPlan = createQueryPlanFromAndCondition({ query_ });
				totalRowCost_ += getRowCostForLogicalComparisonCondition(query_);
				break;
			case "like":
			case "custom":

			case "or":
			case "not":
				return { type_: "full-scan" };
		}

		switch (subPlan.type_) {
			case "range-query":
			case "point-lookup":
			case "intersection-of-rows":
				subPlans.push(subPlan);
				break;
			case "union-of-rows":
				subPlans.push(...subPlan.plans_);
				break;
			case "full-scan":
				return { type_: "full-scan" };
		}
	}

	return {
		plans_: subPlans,
		rowCost_: totalRowCost_ / conditionLength,
		type_: "sub-plans",
	};
};

/**
 * - `RangeScanPlan` -> if ALL the sub-conditions can use the same index AND at least one sub condition would already require a range scan (on the entire index)
 *
 * - `UnionOfRowsPlan` -> if ALL the sub-conditions can use different indexes individually
 *
 * - `FullScanPlan` -> if at least ONE of the sub-conditions cannot use an index
 */
const createQueryPlanFromOrCondition: QueryPlanCreator<
	OrCondition,
	RangeLookupPlan | UnionOfRowsPlan | FullScanPlan
> = (ctx) => {
	const { query_, orderBy_: _, ...limitAndOffset } = ctx;

	const subConditionPlansOrFullScanPlan =
		createPlansForSubConditionsInOrCondition(query_.conditions_.values());

	if (subConditionPlansOrFullScanPlan.type_ === "full-scan")
		return createFullScanPlan(ctx);

	const { plans_: subConditionPlans, rowCost_: averageRowMaterializationCost } =
		subConditionPlansOrFullScanPlan;

	// Check if all the conditions affect a single column-like / can use the same index

	return {
		...limitAndOffset,
		dedupe_: true, // ensure they are dsijoint or not,
		plans_: subConditionPlans,
		type_: "union-of-rows",
	};
};

const createQueryPlanFromAndCondition: QueryPlanCreator<
	AndCondition,
	RangeLookupPlan | IntersectionOfRowsPlan | FullScanPlan
> = (ctx) => {
	const { query_, orderBy_, ...limitAndOffset } = ctx;

	const bestQueryableIndex = getBestIndexForAndCondition(query_, orderBy_);

	if (!bestQueryableIndex) return createFullScanPlan(ctx);
};

export const createQueryPlan: QueryPlanCreator<QueryCondition, QueryPlan> = (
	ctx,
) => {
	switch (ctx.query_.type) {
		case "eq":
			return createQueryPlanFromEqualityCondition({
				...ctx,
				query_: ctx.query_,
			});
		case "gt":
		case "lt":
		case "range":
			return createQueryPlanFromRangeishCondition({
				...ctx,
				query_: ctx.query_,
			});
		case "inArray":
			return createQueryPlanFromInArrayCondition({
				...ctx,
				query_: ctx.query_,
			});
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
			return createQueryPlanFromHasishCondition({
				...ctx,
				query_: ctx.query_,
			});
		case "isNull":
			return createQueryPlanFromIsNullCondition({ ...ctx, query_: ctx.query_ });
		case "like":
			return createQueryPlanFromLikeCondition({ ...ctx, query_: ctx.query_ });
		case "or":
			return createQueryPlanFromOrCondition({ ...ctx, query_: ctx.query_ });
		case "and":
			return createQueryPlanFromAndCondition({ ...ctx, query_: ctx.query_ });

		// Can never be used on their own with indexes
		case "custom":
		case "not":
			return createFullScanPlan(ctx);

		default:
			throw DrizzlidbError.fromNever(ctx.query_);
	}
};
