import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import {
	EqualityCondition,
	InArrayCondition,
	type NotCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeInArrayCondition } from "./inArray";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

const { inArray } = QueryConditionMethods;

describe(normalizeInArrayCondition.name, () => {
	describe("value dedup", () => {
		it("returns an InArrayCondition whose values contain no duplicates", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [1, 2, 2, 3, 3, 3]),
			) as InArrayCondition;

			expect(normalized.type).toBe("inArray");
			expect(normalized.value).toStrictEqual([1, 2, 3]);
		});

		it("preserves the negated flag and deduped values for a multi-element negated array", () => {
			const normalized = normalizeInArrayCondition(
				new InArrayCondition(mockColumn, [1, 2, 2, 3], true),
			) as InArrayCondition;

			expect(normalized.type).toBe("inArray");
			expect(normalized.negated).toBeTrue();
			expect(normalized.value).toStrictEqual([1, 2, 3]);
		});
	});

	describe("single-value collapse", () => {
		it("converts a single-value inArray into an EqualityCondition with that value", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [42]),
			) as EqualityCondition;

			expect(normalized.type).toBe("eq");
			expect(normalized.value).toBe(42);
			expect(normalized.columnLike).toBe(mockColumn);
		});

		it("wraps a negated single-value inArray in NotCondition(eq)", () => {
			const normalized = normalizeInArrayCondition(
				new InArrayCondition(mockColumn, [42], true),
			) as NotCondition;

			expect(normalized.type).toBe("not");
			expect(normalized.condition).toBeInstanceOf(EqualityCondition);
			expect((normalized.condition as EqualityCondition).value).toBe(42);
		});

		it("collapses a single-value-after-dedup inArray into an EqualityCondition", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [7, 7, 7]),
			) as EqualityCondition;

			expect(normalized.type).toBe("eq");
			expect(normalized.value).toBe(7);
		});
	});

	describe("empty array", () => {
		it("returns undefined for an empty comparison array", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [] as never),
			);

			expect(normalized).toBeUndefined();
		});

		it("returns undefined for a negated empty array (empty never matches regardless of negation)", () => {
			const normalized = normalizeInArrayCondition(
				new InArrayCondition(mockColumn, [], true),
			);

			expect(normalized).toBeUndefined();
		});

		// TODO: spec describes "or(eq(foo, 3), inArray(foo, [])) -> eq(foo, 3)"
		// at the or-normalization layer; the inArray normalizer itself just
		// returns undefined here. The or-level interaction is covered in
		// or.test.ts. Skipping here to avoid a redundant cross-layer check.
		it.skip("documented or-level use: leaves the inArray arm undefined so the or normalizer can drop it", () => {});
	});
});
