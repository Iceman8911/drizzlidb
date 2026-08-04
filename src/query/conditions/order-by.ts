import { type AnyQueryArgColumn, path } from "../shared/utils";

// TODO: Allow custom js callbacks

type QueryOrderDirection = "asc" | "desc";

export interface QueryOrderShape {
	columnLike: AnyQueryArgColumn;
	dir_: QueryOrderDirection;
}

const asc = (columnLike: AnyQueryArgColumn): QueryOrderShape => ({
	columnLike,
	dir_: "asc",
});

const desc = (columnLike: AnyQueryArgColumn): QueryOrderShape => ({
	columnLike,
	dir_: "desc",
});

/** Small object for containing the helper query ordering methods */
export const QueryOrderMethods = {
	asc,
	desc,
	path,
} as const;
export type QueryOrderMethods = typeof QueryOrderMethods;
