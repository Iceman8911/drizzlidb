import type {
	ColumnLike,
	DoesColumnLikeHaveOrderingSemantics,
	GetColumnFromColumnLike,
	InferOutputTypeFromColumnLike,
} from "@/column/shared/column-like";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type { AtLeastOne } from "@/shared/types/util";

/** A comparator in the style of `Array.prototype.sort`, returning a negative number if `a` should come before `b`, a positive number if it should come after, and `0` if they're equal */
export type OrderByComparator<TColumnLike extends ColumnLike = ColumnLike> = (
	a: InferOutputTypeFromColumnLike<TColumnLike>,
	b: InferOutputTypeFromColumnLike<TColumnLike>,
) => number;

interface OrderByConditionBase {
	columnLike: ColumnLike;
}

export type OrderByCondition = OrderByConditionBase &
	(
		| {
				dir: "asc" | "desc";
		  }
		| { dir: "custom"; compare: OrderByComparator }
	);

export type AtLeastOneOrderByCondition = AtLeastOne<OrderByCondition>;

type InvalidColumnLikeForOrderingErrorMessage<TColumnLike extends ColumnLike> =
	CreateDrizzlidbErrorMessage<`The column '${GetColumnFromColumnLike<TColumnLike>["name"]}' cannot be used for ordering since it lacks sensible sorting semantics`>;

const asc = function <TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: InvalidColumnLikeForOrderingErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
): OrderByCondition {
	return {
		columnLike,
		dir: "asc",
	};
};

const desc = function <TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: InvalidColumnLikeForOrderingErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
): OrderByCondition {
	return {
		columnLike,
		dir: "desc",
	};
};

/**
 * Orders rows using a user-provided comparator, in the style of `Array.prototype.sort`.
 *
 * Unlike `asc()` and `desc()`, the ordering can never be delegated to index iteration and is always applied in-memory after filtering.
 * Since any sensible comparator can be provided, no ordering-semantics check is performed on the column-like.
 */
const custom = <TColumnLike extends ColumnLike>(
	columnLike: TColumnLike,
	compare: OrderByComparator<TColumnLike>,
): OrderByCondition => ({
	columnLike,
	compare,
	dir: "custom",
});

/** Small object for containing the helper query ordering methods */
export const QueryOrderMethods = {
	asc,
	custom,
	desc,
} as const;
export type QueryOrderMethods = typeof QueryOrderMethods;
