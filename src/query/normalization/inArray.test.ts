import { describe, expect, it } from "bun:test";
import { number, serial, string } from "@/column";
import { createTable } from "@/table";
import {
	EqualityCondition,
	InArrayCondition,
	type NotCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeInArrayCondition } from "./inArray";

const TestTable = createTable(
	"test",
	{
		id: serial(),
		label: string(),
		value: number(),
	},
	({ id }, { pk }) => [pk().on(id)],
);
const mockColumn = TestTable.columns.value;

const { inArray } = QueryConditionMethods;

describe(normalizeInArrayCondition.name, () => {
	describe("value dedup", () => {
		it("returns an InArrayCondition whose values contain no duplicates", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [1, 2, 2, 3, 3, 3]),
			) as InArrayCondition;

			expect(normalized.type).toBe("inArray");
			expect(normalized.value_).toStrictEqual([1, 2, 3]);
		});

		it("preserves the negated flag and deduped values for a multi-element negated array", () => {
			const normalized = normalizeInArrayCondition(
				new InArrayCondition(mockColumn, [1, 2, 2, 3], true),
			) as InArrayCondition;

			expect(normalized.type).toBe("inArray");
			expect(normalized.negated).toBeTrue();
			expect(normalized.value_).toStrictEqual([1, 2, 3]);
		});
	});

	describe("ascending order sorting", () => {
		it("sorts comparison values in ascending order", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [4, 2, 1, 3]),
			);

			expect(normalized?.type).toBe("inArray");
			expect((normalized as InArrayCondition).value_).toStrictEqual([
				1, 2, 3, 4,
			]);
		});
	});

	describe("single-value collapse", () => {
		it("converts a single-value inArray into an EqualityCondition with that value", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [42]),
			) as EqualityCondition;

			expect(normalized.type).toBe("eq");
			expect(normalized.value_).toBe(42);
			expect(normalized.columnLike_).toBe(mockColumn);
		});

		it("wraps a negated single-value inArray in NotCondition(eq)", () => {
			const normalized = normalizeInArrayCondition(
				new InArrayCondition(mockColumn, [42], true),
			) as NotCondition;

			expect(normalized.type).toBe("not");
			expect(normalized.condition_).toBeInstanceOf(EqualityCondition);
			expect((normalized.condition_ as EqualityCondition).value_).toBe(42);
		});

		it("collapses a single-value-after-dedup inArray into an EqualityCondition", () => {
			const normalized = normalizeInArrayCondition(
				inArray(mockColumn, [7, 7, 7]),
			) as EqualityCondition;

			expect(normalized.type).toBe("eq");
			expect(normalized.value_).toBe(7);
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
				new InArrayCondition(mockColumn, [] as never, true),
			);

			expect(normalized).toBeUndefined();
		});
	});
});
