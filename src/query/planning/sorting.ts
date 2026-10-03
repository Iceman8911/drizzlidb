import type { StorageScanDirection } from "@/adapter/base";
import { areColumnLikesEqual } from "@/column/base";
import type { AnyIdxBuilderResult } from "@/table/index-builder";
import type {
	AtLeastOneOrderByCondition,
	OrderByCondition,
} from "../conditions/order-by";

export const getQueryDirectionOrOrderingIfIndexSatisfiesSorting = (
	orderBy_: AtLeastOneOrderByCondition | undefined,
	{ columnLikes: indexColumnLikes }: AnyIdxBuilderResult,
): {
	direction_?: StorageScanDirection;
	orderBy_?: AtLeastOneOrderByCondition;
} => {
	// If no sorting conditions are specified, default to ascending order
	if (!orderBy_) return { direction_: "next" };

	// The ordering conditions should never be more than the column-likes of the index
	if (orderBy_.length > indexColumnLikes.length) return { orderBy_ };

	let direction: OrderByCondition["dir"] | undefined;

	for (let i = 0; i < orderBy_.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const { columnLike, dir } = orderBy_[i]!;

		// All sorting conditions must be on the index key columns, otherwise we can't satisfy the orderBy with a single scan.
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		if (!areColumnLikesEqual(indexColumnLikes[i]!, columnLike))
			return { orderBy_ };

		if (!direction) direction = dir;
		// All sorting conditions must have the same direction, otherwise we can't satisfy the orderBy with a single scan.
		else if (direction !== dir) return { orderBy_ };
	}

	if (direction) return { direction_: direction === "asc" ? "next" : "prev" };

	return { orderBy_ };
};

export const doesIndexSatisfySorting = (
	orderBy: AtLeastOneOrderByCondition,
	index: AnyIdxBuilderResult,
): boolean =>
	!!getQueryDirectionOrOrderingIfIndexSatisfiesSorting(orderBy, index)
		.direction_;
