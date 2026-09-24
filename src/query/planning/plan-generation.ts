import type {
	StorageKeyPath,
	StorageKeyRange,
	StorageScanDirection,
} from "@/adapter/base";
import type { AdapterValidKey } from "@/adapter/shared";
import {
	areColumnLikesEqual,
	getColumnFromColumnLike,
	getTableFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { AtLeastOne } from "@/shared/types/util";
import type { AnyIdxBuilderResult, IdxName } from "@/table/index-builder";
import type { OrderByCondition } from "../conditions/order-by";
import type { QueryCondition } from "../conditions/where";

interface PrimaryKeyIndexTarget {
	readonly keyPath_: StorageKeyPath;
	readonly kind_: "primary";
}

interface SecondaryKeyIndexTarget {
	readonly keyPath_: StorageKeyPath;
	readonly kind_: "secondary";
	readonly multiEntry_: boolean;
	readonly name_: IdxName;
	readonly unique_: boolean;
}

type IndexTarget = PrimaryKeyIndexTarget | SecondaryKeyIndexTarget;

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
	/**
	 * Since these conditions couldn't be compressed into the intersection query, they need to be filtered against the queried results
	 */
	readonly residual_?: ReadonlyArray<QueryCondition>;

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
		IndexPlanProps {}

interface RangeScanPlanBase {
	/** If `undefined`, the whole index is scanned, else the index is queried directly */
	readonly range_?: StorageKeyRange;
	readonly type_: "range-scan";
}

/**
 * Bounded scans between an optional range
 */
interface RangeScanPlan
	extends RangeScanPlanBase,
		GeneralPlanProps,
		IndexPlanProps {}

/** Plans that can be nested within others */
type SubPlans = ReadonlyArray<
	(PointLookupPlanBase & IndexPlanProps) | (RangeScanPlanBase & IndexPlanProps)
>;

/**
 * Only a plausible choice when we need an intersection or union of results, but each condition is indexed and "small" enough
 */
interface KeysFirstThenFetchPlan extends GeneralPlanProps {
	/** How the resulting keys of the executed plans should be combined */
	readonly combine_: "intersect" | "union";
	readonly plans_: SubPlans;
	readonly type_: "keys-first-then-fetch";
}

/**
 * When the union of multiple plan execution results is required.
 *
 * Here, limits and offsets MUST be applied after unioning.
 */
interface UnionOfQueryPlan extends GeneralPlanProps {
	/**
	 * If `true`, plan execution results are deduped, else they are assumed to not need deduping (i.e it can be proved before execution that all plan execution results would be disjoint)
	 */
	readonly dedupe_?: boolean;
	readonly plans_: SubPlans;
	readonly type_: "union-of-queries";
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
	| RangeScanPlan
	| KeysFirstThenFetchPlan
	| UnionOfQueryPlan
	| FullScanPlan;

const getScanDirectionIfSortingIsSatisfiableByIndex = (
	orderBy_: SortingConditions | undefined,
	{ columnLikes: indexColumnLikes }: AnyIdxBuilderResult,
): StorageScanDirection | undefined => {
	// If no sorting conditions are specified, default to ascending order
	if (!orderBy_) return "next";

	// The ordering conditions should never be more than the column-likes of the index
	if (orderBy_.length > indexColumnLikes.length) return;

	let direction: OrderByCondition["dir"] | undefined;

	for (let i = 0; i < orderBy_.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const { columnLike, dir } = orderBy_[i]!;

		// All sorting conditions must be on the index key columns, otherwise we can't satisfy the orderBy with a single scan.
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		if (!areColumnLikesEqual(indexColumnLikes[i]!, columnLike)) return;

		if (!direction) direction = dir;
		// All sorting conditions must have the same direction, otherwise we can't satisfy the orderBy with a single scan.
		else if (direction !== dir) return;
	}

	if (direction) return direction === "asc" ? "next" : "prev";
};

interface CreateQueryPlanContext extends LimitAndOffset {
	readonly orderBy_?: SortingConditions;
	readonly query_: QueryCondition;
}

const createFullScanPlan = ({
	orderBy_,
	query_,
	limit_,
	offset_,
}: CreateQueryPlanContext): FullScanPlan => {
	let possibleScanDirection: StorageScanDirection | undefined;

	// Full scans are always done on the table level, so we use the table primary key
	if (orderBy_)
		possibleScanDirection = getScanDirectionIfSortingIsSatisfiableByIndex(
			orderBy_,
			getTableFromColumnLike(orderBy_[0].columnLike).pk,
		);

	return {
		direction_: possibleScanDirection,
		limit_,
		offset_,
		orderBy_: possibleScanDirection ? undefined : orderBy_,
		query_,
		type_: "full-scan",
	};
};

export const createQueryPlan = (ctx: CreateQueryPlanContext): QueryPlan =>
	createFullScanPlan(ctx);
