import { describe, expect, it } from "bun:test";
import { number } from "../../../column";
import { createTable } from "../../../table";
import {
	AndCondition,
	GreaterThanCondition,
	LessThanCondition,
	OrCondition,
} from "../../conditions/where";
import {
	deduplicatePartiallyBoundedRangeConditions,
	expandNestedConditions,
} from "./range";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

describe(expandNestedConditions.name, () => {
	it("should flatten nested and conditions", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const and1 = new AndCondition([gt1]);
		const and2 = new AndCondition([and1, gt2]);

		const expanded = expandNestedConditions(and2);
		expect(expanded.conditions.size).toBe(2);
	});

	it("should flatten nested or conditions", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const or1 = new OrCondition([gt1]);
		const or2 = new OrCondition([or1, gt2]);

		const expanded = expandNestedConditions(or2);
		expect(expanded.conditions.size).toBe(2);
	});
});

describe(deduplicatePartiallyBoundedRangeConditions.name, () => {
	it("should pick narrowest gt condition for and", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const and = new AndCondition([gt1, gt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(and);
		expect(deduped.conditions.size).toBe(1);
	});

	it("should pick widest gt condition for or", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const or = new OrCondition([gt1, gt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(or);
		expect(deduped.conditions.size).toBe(1);
	});

	it("should pick narrowest lt condition for and", () => {
		const lt1 = new LessThanCondition(mockColumn, 5, false);
		const lt2 = new LessThanCondition(mockColumn, 20, false);
		const and = new AndCondition([lt1, lt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(and);
		expect(deduped.conditions.size).toBe(1);
	});
});
