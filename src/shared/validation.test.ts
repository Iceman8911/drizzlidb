import { describe, expect, it } from "bun:test";
import type { Integer, NonNanNumber, NonNegativeInteger } from "./validation";
import { isInteger, isNonNanNumber, isNonNegativeInteger } from "./validation";

describe(isInteger, () => {
	it("returns true for integers", () => {
		expect(isInteger(0)).toBe(true);
		expect(isInteger(42)).toBe(true);
		expect(isInteger(-1)).toBe(true);
		expect(isInteger(Number.MAX_SAFE_INTEGER)).toBe(true);
		expect(isInteger(Number.MIN_SAFE_INTEGER)).toBe(true);

		// -0 is an integer for Number.isInteger purposes.
		expect(isInteger(-0)).toBe(true);
	});

	it("returns false for non-integers and non-numbers", () => {
		expect(isInteger(1.5)).toBe(false);
		expect(isInteger(Number.NaN)).toBe(false);
		expect(isInteger(Number.POSITIVE_INFINITY)).toBe(false);
		expect(isInteger(Number.NEGATIVE_INFINITY)).toBe(false);

		// Non-number values are not coerced by Number.isInteger.
		expect(isInteger("1")).toBe(false);
		expect(isInteger(1n)).toBe(false);
		expect(isInteger(null)).toBe(false);
		expect(isInteger(undefined)).toBe(false);
		expect(isInteger(true)).toBe(false);
		expect(isInteger({})).toBe(false);
		expect(isInteger([])).toBe(false);
	});

	it("acts as a type guard for the Integer branded type", () => {
		const value: number = 3;

		if (isInteger(value)) {
			expect(value satisfies Integer).toBe(value);
		} else {
			expect(value).toBe(1.5);
		}
	});
});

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

describe(isNonNegativeInteger, () => {
	it("returns true for zero and positive integers", () => {
		expect(isNonNegativeInteger(0)).toBe(true);
		expect(isNonNegativeInteger(1)).toBe(true);
		expect(isNonNegativeInteger(42)).toBe(true);
		expect(isNonNegativeInteger(Number.MAX_SAFE_INTEGER)).toBe(true);
	});

	it("returns false for negative integers", () => {
		expect(isNonNegativeInteger(-1)).toBe(false);
		expect(isNonNegativeInteger(Number.MIN_SAFE_INTEGER)).toBe(false);
	});

	it("returns false for non-integer numbers", () => {
		expect(isNonNegativeInteger(0.5)).toBe(false);
		expect(isNonNegativeInteger(-0.5)).toBe(false);
		expect(isNonNegativeInteger(Number.POSITIVE_INFINITY)).toBe(false);
		expect(isNonNegativeInteger(Number.NaN)).toBe(false);
	});

	it("returns false for non-number values", () => {
		expect(isNonNegativeInteger("0")).toBe(false);
		expect(isNonNegativeInteger(null)).toBe(false);
		expect(isNonNegativeInteger(undefined)).toBe(false);
		expect(isNonNegativeInteger(true)).toBe(false);
		expect(isNonNegativeInteger({})).toBe(false);
		expect(isNonNegativeInteger([])).toBe(false);
	});

	it("acts as a type guard for the NonNegativeInteger branded type", () => {
		const value: number = 7;

		if (isNonNegativeInteger(value)) {
			expect(value satisfies NonNegativeInteger).toBe(value);
		} else {
			expect(value).toBe(-1);
		}
	});
});
