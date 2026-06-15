import { describe, expect, it } from "bun:test";
import { number } from "../../../column";
import { createTable } from "../../../table";
import {
	AndCondition,
	EqualityCondition,
	NotCondition,
	OrCondition,
} from "../../conditions/where";
import {
	chainValueConditonMapKeys,
	normalizeOtherRelevantConditionsInLogicalComparisonCondition,
} from "./util";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

describe(chainValueConditonMapKeys.name, () => {
	it("should iterate through all map keys from multiple maps", () => {
		const map1 = new Map([["key1", []]]);
		const map2 = new Map([["key2", []]]);

		const keys = [...chainValueConditonMapKeys(map1, map2)];

		expect(keys).toContainAllValues(["key1", "key2"]);
	});

	it("should handle overlapping keys from multiple maps", () => {
		const map1 = new Map([["key1", []]]);
		const map2 = new Map([["key1", []]]);

		const keys = [...chainValueConditonMapKeys(map1, map2)];

		expect(keys.length).toBeGreaterThan(0);
	});
});

describe(
	normalizeOtherRelevantConditionsInLogicalComparisonCondition.name,
	() => {
		it("should normalize nested not conditions in and", () => {
			const eq = new EqualityCondition(mockColumn, 10);
			const not = new NotCondition(eq);
			const and = new AndCondition([not]);

			const normalized =
				normalizeOtherRelevantConditionsInLogicalComparisonCondition(and);
			expect(normalized).toBeDefined();
		});

		it("should normalize nested or within and", () => {
			const eq1 = new EqualityCondition(mockColumn, 1);
			const eq2 = new EqualityCondition(mockColumn, 2);
			const or = new OrCondition([eq1, eq2]);
			const and = new AndCondition([or]);

			const normalized =
				normalizeOtherRelevantConditionsInLogicalComparisonCondition(and);
			expect(normalized).toBeDefined();
		});

		it("should throw when nested and found within and", () => {
			const eq1 = new EqualityCondition(mockColumn, 1);
			const eq2 = new EqualityCondition(mockColumn, 2);
			const innerAnd = new AndCondition([eq1]);
			const outerAnd = new AndCondition([innerAnd, eq2]);

			expect(() =>
				normalizeOtherRelevantConditionsInLogicalComparisonCondition(outerAnd),
			).toThrow();
		});
	},
);
