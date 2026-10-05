import type {
	ColumnLike,
	DoesColumnLikeHaveOrderingSemantics,
	GetColumnFromColumnLike,
} from "@/column/shared/column-like";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type { AtLeastOne } from "@/shared/types/util";

type OrderByDirection = "asc" | "desc" | "custom";

export interface OrderByCondition {
	columnLike: ColumnLike;
	dir: OrderByDirection;
}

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
/** Small object for containing the helper query ordering methods */
export const QueryOrderMethods = {
	asc,
	desc,
} as const;
export type QueryOrderMethods = typeof QueryOrderMethods;
