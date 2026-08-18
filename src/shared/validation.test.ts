import { describe, expect, it } from "bun:test";
import type { NonNanNumber } from "./validation";
import { isNonNanNumber } from "./validation";

describe(isNonNanNumber, () => {
	it("returns true for finite numbers", () => {
		expect(isNonNanNumber(0)).toBe(true);
		expect(isNonNanNumber(1)).toBe(true);
		expect(isNonNanNumber(-1.5)).toBe(true);
		expect(isNonNanNumber(Number.MAX_SAFE_INTEGER)).toBe(true);
		expect(isNonNanNumber(Number.MIN_VALUE)).toBe(true);

		// These are numbers, just not representable in the standard way.
		expect(isNonNanNumber(Number.POSITIVE_INFINITY)).toBe(true);
		expect(isNonNanNumber(Number.NEGATIVE_INFINITY)).toBe(true);
		expect(isNonNanNumber(-0)).toBe(true);
	});

	it("returns false for NaN (and only NaN)", () => {
		expect(isNonNanNumber(Number.NaN)).toBe(false);

		// NaN is the only value that is not equal to itself, so a pure
		// `!Number.isNaN` check must also accept every other value.
		expect(isNonNanNumber("0")).toBe(true);
		expect(isNonNanNumber(null)).toBe(true);
		expect(isNonNanNumber(undefined)).toBe(true);
		expect(isNonNanNumber(true)).toBe(true);
		expect(isNonNanNumber({})).toBe(true);
		expect(isNonNanNumber([])).toBe(true);
	});

	it("acts as a type guard for the NonNanNumber branded type", () => {
		const value: number = 4.2;

		if (isNonNanNumber(value)) {
			expect(value satisfies NonNanNumber).toBe(value);
		} else {
			expect(value).toBe(Number.NaN);
		}
	});
});
