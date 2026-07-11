import { describe, expect, it } from "bun:test";
import { getAllUpperAndLowerCaseCombinations } from "./util";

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
