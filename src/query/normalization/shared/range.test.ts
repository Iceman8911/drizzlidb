import { describe, expect, it } from "bun:test";
import { number, serial } from "../../../column";
import { createTable } from "../../../table";
import {
	AndCondition,
	EqualityCondition,
	GreaterThanCondition,
	LessThanCondition,
	OrCondition,
} from "../../conditions/where";
import {
	deduplicatePartiallyBoundedRangeConditions,
	expandNestedConditions,
} from "./range";

const TestTable = createTable(
	"test",
	{
		id: serial(),
		other: number(),
		value: number(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

const mockColumn = TestTable.columns.value;
const otherColumn = TestTable.columns.other;

describe(expandNestedConditions.name, () => {
	it("should flatten nested and conditions", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const and1 = new AndCondition([gt1]);
		const and2 = new AndCondition([and1, gt2]);

		const expanded = expandNestedConditions(and2);
		expect(expanded.conditions_.size).toBe(2);
	});

	it("should flatten nested or conditions", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const or1 = new OrCondition([gt1]);
		const or2 = new OrCondition([or1, gt2]);

		const expanded = expandNestedConditions(or2);
		expect(expanded.conditions_.size).toBe(2);
	});

	it("should flatten deeply nested (3-level) and conditions down to leaves", () => {
		// and(and(and(eq))) -> eq (single leaf exposed).
		const leaf = new EqualityCondition(mockColumn, 1);
		const level1 = new AndCondition([leaf]);
		const level2 = new AndCondition([level1]);
		const level3 = new AndCondition([level2]);

		const expanded = expandNestedConditions(level3);

		expect(expanded.conditions_.size).toBe(1);
		expect(expanded).toBeInstanceOf(AndCondition);
	});
});

describe(deduplicatePartiallyBoundedRangeConditions.name, () => {
	it("should pick narrowest gt condition for and", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const and = new AndCondition([gt1, gt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(and);
		expect(deduped.conditions_.size).toBe(1);
	});

	it("should pick widest gt condition for or", () => {
		const gt1 = new GreaterThanCondition(mockColumn, 5, false);
		const gt2 = new GreaterThanCondition(mockColumn, 10, false);
		const or = new OrCondition([gt1, gt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(or);
		expect(deduped.conditions_.size).toBe(1);
	});

	it("should pick narrowest lt condition for and", () => {
		const lt1 = new LessThanCondition(mockColumn, 5, false);
		const lt2 = new LessThanCondition(mockColumn, 20, false);
		const and = new AndCondition([lt1, lt2]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(and);
		expect(deduped.conditions_.size).toBe(1);
	});

	it("preserves gt conditions targeting different columns (no cross-column collapse)", () => {
		// and(gt(foo, 5), gt(bar, 10)) should leave two separate gt entries.
		const gtFoo = new GreaterThanCondition(mockColumn, 5, false);
		const gtBar = new GreaterThanCondition(otherColumn, 10, false);
		const and = new AndCondition([gtFoo, gtBar]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(and);

		expect(deduped.valueConditions_.gt.size).toBe(2);
	});

	it("or tiebreak keeps the lowest gt value for the same column", () => {
		// or(gt(c, 10), gt(c, 1)) -> gt(c, 1).
		const gtHigh = new GreaterThanCondition(mockColumn, 10, false);
		const gtLow = new GreaterThanCondition(mockColumn, 1, false);
		const or = new OrCondition([gtHigh, gtLow]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(or);
		const gtEntries = [...deduped.valueConditions_.gt.values()];
		const winningCondition = gtEntries[0]?.[0];

		expect(winningCondition?.value_).toBe(1);
	});

	it("or tiebreak keeps the highest lt value for the same column", () => {
		// or(lt(c, 10), lt(c, 20)) -> lt(c, 20).
		const ltLow = new LessThanCondition(mockColumn, 10, false);
		const ltHigh = new LessThanCondition(mockColumn, 20, false);
		const or = new OrCondition([ltLow, ltHigh]);

		const deduped = deduplicatePartiallyBoundedRangeConditions(or);
		const ltEntries = [...deduped.valueConditions_.lt.values()];
		const winningCondition = ltEntries[0]?.[0];

		expect(winningCondition?.value_).toBe(20);
	});
});
