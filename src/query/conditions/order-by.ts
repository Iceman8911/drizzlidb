import { type AnyQueryArgColumn, path } from "../shared/utils";

// TODO: Allow custom js callbacks

type QueryOrderDirection = "asc" | "desc";

export interface QueryOrderShape {
	columnLike: AnyQueryArgColumn;
	dir: QueryOrderDirection;
}

const asc = (columnLike: AnyQueryArgColumn): QueryOrderShape => ({
	columnLike,
	dir: "asc",
});

const desc = (columnLike: AnyQueryArgColumn): QueryOrderShape => ({
	columnLike,
	dir: "desc",
});

/** Small object for containing the helper query ordering methods */
export const QueryOrderMethods = {
	asc,
	desc,
	path,
} as const;
export type QueryOrderMethods = typeof QueryOrderMethods;
