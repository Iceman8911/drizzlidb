import type {
	StorageKeyPath,
	StorageKeyRange,
	StorageScanDirection,
} from "@/adapter/base";
import type { AdapterValidKey } from "@/adapter/shared";
import { getFullKeyPathFromColumnLike } from "@/column/base";
import type { AtLeastOneOrderByCondition } from "@/query/conditions/order-by";
import { assertAtLeastOne } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	type IdxName,
} from "@/table/index-builder";
import type { QueryCondition } from "../../conditions/where";
import type { SortingCriteria } from "../sorting";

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

/** Basically a transformed index that's more suitable for use in the planner */
export type QueryIndexTarget = PrimaryKeyIndexTarget | SecondaryKeyIndexTarget;

/** Targets whose uniqueness guarantees a point lookup resolves to at most 1 row */
type UniqueIndexTarget =
	| PrimaryKeyIndexTarget
	| (SecondaryKeyIndexTarget & { readonly unique_: true });

const getFullKeyPathFromIndex = (index: AnyIdxBuilderResult): StorageKeyPath =>
	assertAtLeastOne(index.columnLikes.map(getFullKeyPathFromColumnLike));

export const convertIndexToIndexTarget = (
	index: AnyIdxBuilderResult,
): QueryIndexTarget => {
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

/** Narrows `IndexTarget` for the `target_` of a `PointLookupPlan` */
export const isUniqueIndexTarget = (
	target: QueryIndexTarget,
): target is UniqueIndexTarget =>
	target.kind_ === "primary" || target.unique_ === true;

/** Per-query execution context hoisted to top-level plans only. Sub-plans never carry it */
interface QueryContext {
	/**
	 * Either a traversal direction (ordering delegated to the index) or an explicit in-memory sort. Sub-plan probes traverse in `dir_` when it is a direction, else `"next"`.
	 */
	readonly sort_: SortingCriteria;
}

interface ResidualProps {
	/** Conditions evaluated against fetched rows in-memory */
	readonly residual_?: ReadonlyArray<QueryCondition>;
}

interface ProbeContext extends ResidualProps {
	readonly target_: QueryIndexTarget;
}

interface ProbeSubPlanContext {
	/** Useful for lowering an index sorting order across probe sub-plans */
	readonly dir_: StorageScanDirection;
}

/** Exact lookup on a unique target. Returns at most 1 row */
interface PointLookupPlanBase extends ProbeContext {
	readonly key_: AdapterValidKey;
	readonly target_: UniqueIndexTarget;
	readonly type_: "point-lookup";
}
export interface PointLookupPlan extends PointLookupPlanBase, QueryContext {}
export interface PointLookupSubPlan
	extends PointLookupPlanBase,
		ProbeSubPlanContext {}

/**
 * Exact-prefix probe on a non-unique or composite index; 0..n rows share the prefix.
 * A singular key against a composite target must be wrapped in an array beforehand.
 * Provably disjoint from other point/prefix probes on the same non-multiEntry target.
 */
interface PrefixLookupPlanBase extends ProbeContext {
	readonly key_: AdapterValidKey;
	readonly type_: "prefix-lookup";
}
export interface PrefixLookupPlan extends PrefixLookupPlanBase, QueryContext {}
export interface PrefixLookupSubPlan
	extends PrefixLookupPlanBase,
		ProbeSubPlanContext {}

/** Bounded range seek */
interface RangeLookupPlanBase extends ProbeContext {
	readonly range_: StorageKeyRange;
	readonly type_: "range-query";
}
export interface RangeLookupPlan extends RangeLookupPlanBase, QueryContext {}
export interface RangeLookupSubPlan
	extends RangeLookupPlanBase,
		ProbeSubPlanContext {}

/** Whole-index traversal without bounds */
interface IndexScanPlanBase extends ProbeContext {
	readonly type_: "index-scan";
}
export interface IndexScanPlan extends IndexScanPlanBase, QueryContext {}
export interface IndexScanSubPlan
	extends IndexScanPlanBase,
		ProbeSubPlanContext {}

interface CombinationPlanProps extends ResidualProps {
	readonly plans_: QuerySubPlans;
}

interface UnionOfRowsPlanBase extends CombinationPlanProps {
	/**
	 * The planner's disjointness verdict.
	 *
	 * `false` means disjointness was proven statically (all sub-plans are point/prefix probes on one non-multiEntry target); `true` requires deduping during execution.
	 */
	readonly dedupe_: boolean;
	/** `true` -> combine primary keys first, then fetch rows; `false` -> stream rows per sub-plan */
	readonly keysFirst_: boolean;
	readonly type_: "union-of-rows";
}
export interface UnionOfRowsPlan extends UnionOfRowsPlanBase, QueryContext {}
export interface UnionOfRowsSubPlan extends UnionOfRowsPlanBase {}

interface IntersectionOfRowsPlanBase extends CombinationPlanProps {
	readonly type_: "intersection-of-rows";
}
/** Run several plans and reduce to common keys across results.
 *
 * Always fetches keys first and dedupes.
 */
export interface IntersectionOfRowsPlan
	extends IntersectionOfRowsPlanBase,
		QueryContext {}
export interface IntersectionOfRowsSubPlan extends IntersectionOfRowsPlanBase {}

interface DifferenceOfRowsPlanBase {
	/** Plan that results in the larger set of values */
	readonly minuend_: QuerySubPlan;
	/** Plan whose results must be filtered out of `minuend_` */
	readonly subtrahend_: QuerySubPlan;
	readonly type_: "diff-of-rows";
}
/** Useful for cases like not(isNull()), not(has*()), not(inArray()), etc */
export interface DifferenceOfRowsPlan
	extends DifferenceOfRowsPlanBase,
		QueryContext {}
export interface DifferenceOfRowsSubPlan extends DifferenceOfRowsPlanBase {}

export interface FullScanPlan extends QueryContext {
	readonly query_: QueryCondition;
	readonly type_: "full-scan";
}

export type QuerySubPlan =
	| PointLookupSubPlan
	| PrefixLookupSubPlan
	| RangeLookupSubPlan
	| IndexScanSubPlan
	| IntersectionOfRowsSubPlan
	| DifferenceOfRowsSubPlan
	| UnionOfRowsSubPlan;
export type QuerySubPlans = ReadonlyArray<QuerySubPlan>;

export const getSubPlanIndexSortOrder = (
	parentPlanSortingCriteria: SortingCriteria,
): StorageScanDirection =>
	typeof parentPlanSortingCriteria === "string"
		? parentPlanSortingCriteria
		: "next";

export type QueryPlan =
	| PointLookupPlan
	| PrefixLookupPlan
	| RangeLookupPlan
	| IndexScanPlan
	| UnionOfRowsPlan
	| IntersectionOfRowsPlan
	| DifferenceOfRowsPlan
	| FullScanPlan;

export interface QueryPlanCreationCtx<TQueryCondition extends QueryCondition> {
	/** If `true`, the planner will scan the ideal index instead of probing it whenever an index is usable, falling back to a full scan otherwise */
	readonly forceScan_?: boolean;
	/** If `true`, the planner will prioritize plans that avoid row-materialization the most */
	readonly highRowCost_: boolean;
	readonly orderBy_?: AtLeastOneOrderByCondition;
	readonly query_: TQueryCondition;
}

export type QueryPlanCreator<
	TCondition extends QueryCondition,
	TPlan extends QueryPlan,
> = (ctx: QueryPlanCreationCtx<TCondition>) => TPlan;
