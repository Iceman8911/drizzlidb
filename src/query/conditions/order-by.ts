// TODO: Allow custom js callbacks

import type { ColumnLike } from "@/column/shared/column-like";

type QueryOrderDirection = "asc" | "desc";

export interface QueryOrderShape {
	columnLike: ColumnLike;
	dir: QueryOrderDirection;
}

const asc = (columnLike: ColumnLike): QueryOrderShape => ({
	columnLike,
	dir: "asc",
});

const desc = (columnLike: ColumnLike): QueryOrderShape => ({
	columnLike,
	dir: "desc",
});

/** Small object for containing the helper query ordering methods */
export const QueryOrderMethods = {
	asc,
	desc,
} as const;
export type QueryOrderMethods = typeof QueryOrderMethods;
