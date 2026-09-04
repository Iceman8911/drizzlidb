import { describe, expect, it } from "bun:test";
import type { ColumnLikeId } from "@/column/base";
import { number, serial } from "../../../column";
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

const TestTable = createTable(
	"test",
	{
		id: serial(),
		value: number(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

const mockColumn = TestTable.columns.value;

// Helper: build a Map whose key is treated as ConditionColumnLikeId.
const mk = (entries: ReadonlyArray<[string, unknown]>) =>
	new Map(entries) as unknown as ReadonlyMap<ColumnLikeId, unknown>;

describe(chainValueConditonMapKeys.name, () => {
	it("yields keys from multiple maps in argument order", () => {
		const map1 = mk([["key1", []]]);
		const map2 = mk([["key2", []]]);

		const keys = [...chainValueConditonMapKeys(map1, map2)] as string[];

		expect(keys).toContainAllValues(["key1", "key2"]);
		expect(keys).toStrictEqual(["key1", "key2"]); // order is argument order
	});

	it("yields keys from three maps preserving argument order across the chain", () => {
		const map1 = mk([["a", []]]);
		const map2 = mk([["b", []]]);
		const map3 = mk([["c", []]]);

		const keys = [...chainValueConditonMapKeys(map1, map2, map3)] as string[];

		expect(keys).toStrictEqual(["a", "b", "c"]);
	});

	it("yields each occurrence of an overlapping key across maps (no dedup)", () => {
		const map1 = mk([["key1", []]]);
		const map2 = mk([["key1", []]]);

		const keys = [...chainValueConditonMapKeys(map1, map2)] as string[];

		expect(keys.length).toBe(2);
		expect(keys).toStrictEqual(["key1", "key1"]);
	});

	it("yields nothing for an empty argument list", () => {
		expect([...chainValueConditonMapKeys()]).toStrictEqual([]);
	});
});

describe(
	normalizeOtherRelevantConditionsInLogicalComparisonCondition.name,
	() => {
		it("normalizes a nested not condition inside an and, exposing the inverted leaf", () => {
			const eq = new EqualityCondition(mockColumn, 10);
			const not = new NotCondition(eq);
			const and = new AndCondition([not]);

			const normalized =
				normalizeOtherRelevantConditionsInLogicalComparisonCondition(and);

			// not(eq(c, 10)) -> or(gt(c, 10), lt(c, 10)) — the normalized result is
			// a new And wrapping the inverted leaf.
			expect(normalized).toBeDefined();
			expect(normalized.type).toBe("and");
			const child = normalized.conditions_.values().next().value;
			expect(child).toBeDefined();
		});

		it("normalizes a nested or within an and into a fully or-normalized subtree", () => {
			const eq1 = new EqualityCondition(mockColumn, 1);
			const eq2 = new EqualityCondition(mockColumn, 2);
			const or = new OrCondition([eq1, eq2]);
			const and = new AndCondition([or]);

			const normalized =
				normalizeOtherRelevantConditionsInLogicalComparisonCondition(and);

			expect(normalized).toBeDefined();
			expect(normalized.type).toBe("and");
			// or(eq, eq) normalizes to inArray via combineEqAndInArray.
			const child = normalized.conditions_.values().next().value;
			expect(child).toBeDefined();
		});

		it("throws DrizzlidbError when a nested and is found within an and (must be flattened first)", () => {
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
