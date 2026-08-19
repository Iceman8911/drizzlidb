import type { Tagged } from "type-fest";

export type Integer = Tagged<number, "int">;

export const isInteger = (val: unknown): val is Integer =>
	Number.isInteger(val);

export type NonNanNumber = Tagged<number, "not-nan">;

export const isNonNanNumber = (val: unknown): val is NonNanNumber =>
	!Number.isNaN(val);

export type NonNegativeInteger = Tagged<
	Integer | NonNanNumber,
	"non-negative-int"
>;

export const isNonNegativeInteger = (val: unknown): val is NonNegativeInteger =>
	isInteger(val) && isNonNanNumber(val) && val >= 0;
