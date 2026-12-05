import type { StorageScanDirection } from "@/adapter/base";
import { areColumnLikesEqual } from "@/column/base";
import { isArray } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
} from "@/table/index-builder";
import type {
	AtLeastOneOrderByCondition,
	OrderByCondition,
} from "../conditions/order-by";

/** A direction that a given index must be iterated in, or at least one ordering condition that will be used for sorting the results */
export type SortingCriteria = StorageScanDirection | AtLeastOneOrderByCondition;

export const getSortingCriteriaFromIndex = (
	orderBy: AtLeastOneOrderByCondition | undefined,
	{ columnLikes: indexColumnLikes, type }: AnyIdxBuilderResult,
	/** Count of query ranges the candidate would execute. A multi-range union concatenates its segments in enumeration order, which is not globally index-ordered, so requested sorting cannot be delegated to the index for multi-range candidates
	 *
	 * TODO: At least for now...
	 */
	rangeCount = 1,
): SortingCriteria => {
	if (
		// If no sorting conditions are specified, default to ascending order
		!orderBy ||
		// Multi-entry indexes are not really usable in sorting, so default to ascending order
		type === IdxBuilderTypeEnum.MultiEntry
	)
		return "next";

	// Multi-range unions can only sort in-memory
	if (rangeCount > 1) return orderBy;

	// The ordering conditions should never be more than the column-likes of the index
	if (orderBy.length > indexColumnLikes.length) return orderBy;

	let direction: OrderByCondition["dir"] | undefined;

	for (let i = 0; i < orderBy.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const { columnLike, dir } = orderBy[i]!;

		// All sorting conditions must be on the index key columns, otherwise we can't satisfy the orderBy with a single scan.
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		if (!areColumnLikesEqual(indexColumnLikes[i]!, columnLike)) return orderBy;

		if (!direction) direction = dir;
		// All sorting conditions must have the same direction, otherwise we can't satisfy the orderBy with a single scan.
		else if (direction !== dir) return orderBy;
	}

	if (direction && direction !== "custom")
		return direction === "asc" ? "next" : "prev";

	return orderBy;
};

export const canSortingCriteriaBeDelegatedToIndexOrdering = (
	criteria: SortingCriteria,
): boolean => !isArray(criteria);
