import type { Tagged } from "type-fest";

export type NonNanNumber = Tagged<number, "not-nan">;

export const isNonNanNumber = (val: unknown): val is NonNanNumber =>
	!Number.isNaN(val);
