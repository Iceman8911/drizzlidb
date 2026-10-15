import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import type { AtLeastOne } from "./types/util";
import {
	assertAtLeastOne,
	getAllUpperAndLowerCaseCombinations,
	getValueTypeName,
} from "./util";

describe(getValueTypeName.name, () => {
	it("returns the tag for primitives", () => {
		expect(getValueTypeName(1)).toBe("Number");
		expect(getValueTypeName("a")).toBe("String");
		expect(getValueTypeName(true)).toBe("Boolean");
		expect(getValueTypeName(1n)).toBe("BigInt");
		expect(getValueTypeName(Symbol("s"))).toBe("Symbol");
	});

	it("returns Null/Undefined for nullish values (where typeof falls short)", () => {
		expect(getValueTypeName(null)).toBe("Null");
		expect(getValueTypeName(undefined)).toBe("Undefined");
	});

	it("returns specific tags for binary shapes (better than `typeof === 'object'`)", () => {
		expect(getValueTypeName(new ArrayBuffer(0))).toBe("ArrayBuffer");
		expect(getValueTypeName(new Uint8Array(1))).toBe("Uint8Array");
		expect(getValueTypeName(new Int32Array(1))).toBe("Int32Array");
	});

	it("returns the constructor tag for class instances", () => {
		expect(getValueTypeName(new Date())).toBe("Date");
		expect(getValueTypeName(new Blob())).toBe("Blob");
		expect(getValueTypeName(/x/)).toBe("RegExp");
		expect(getValueTypeName(new Map())).toBe("Map");
		expect(getValueTypeName(new Set())).toBe("Set");
	});

	it("returns 'Object' for plain objects and 'Array' for arrays", () => {
		expect(getValueTypeName({})).toBe("Object");
		expect(getValueTypeName([])).toBe("Array");
	});
});

describe(getAllUpperAndLowerCaseCombinations.name, () => {
	it("should get all possible uppercase and lowercase combinations of given strings", () => {
		expect(getAllUpperAndLowerCaseCombinations("A")).toContainAllValues([
			"a",
			"A",
		]);

		expect(getAllUpperAndLowerCaseCombinations("aB")).toContainAllValues([
			"ab",
			"Ab",
			"aB",
			"AB",
		]);

		expect(getAllUpperAndLowerCaseCombinations("aBc")).toContainAllValues([
			"abc",
			"Abc",
			"aBc",
			"ABc",
			"abC",
			"AbC",
			"aBC",
			"ABC",
		]);

		expect(getAllUpperAndLowerCaseCombinations("aBCd")).toContainAllValues([
			"abcd",
			"Abcd",
			"aBcd",
			"ABcd",
			"abCd",
			"AbCd",
			"aBCd",
			"ABCd",
			"abcD",
			"AbcD",
			"aBcD",
			"ABcD",
			"abCD",
			"AbCD",
			"aBCD",
			"ABCD",
		]);

		expect(getAllUpperAndLowerCaseCombinations("aBCdE")).toContainAllValues([
			"abcde",
			"Abcde",
			"aBcde",
			"ABcde",
			"abCde",
			"AbCde",
			"aBCde",
			"ABCde",
			"abcDe",
			"AbcDe",
			"aBcDe",
			"ABcDe",
			"abCDe",
			"AbCDe",
			"aBCDe",
			"ABCDe",
			"abcdE",
			"AbcdE",
			"aBcdE",
			"ABcdE",
			"abCdE",
			"AbCdE",
			"aBCdE",
			"ABCdE",
			"abcDE",
			"AbcDE",
			"aBcDE",
			"ABcDE",
			"abCDE",
			"AbCDE",
			"aBCDE",
			"ABCDE",
		]);
	});
});

describe(assertAtLeastOne, () => {
	it("should ensure the array has at least a single element", () => {
		expectToThrowDrizzlidbError(
			() => assertAtLeastOne([]),
			DrizzlidbErrorCodeEnum.InternalError,
		);

		expect(assertAtLeastOne([1])).toStrictEqual([1]);
	});

	it("should narrow the array's type", () => {
		expectTypeOf(assertAtLeastOne([1])).toEqualTypeOf<AtLeastOne<number>>;
	});
});
