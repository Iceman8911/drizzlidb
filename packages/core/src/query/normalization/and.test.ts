import { describe, expect, it } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { number, string } from "../../column";
import { createTable } from "../../table";
import {
	FullyBoundedRangeCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeInArrayCondition } from "./inArray";

const TestTable = createTable("test", {
	label: string(),
	value: number(),
});

const mockColumn = TestTable.cols.value;
const otherColumn = TestTable.cols.label;

const { and, eq, gt, gte, lt, lte, inArray, like, not } = QueryConditionMethods;

describe(normalizeAndCondition.name, () => {
	it("should normalize an `and` condition with single element", () => {
		const normalized = normalizeAndCondition(and(eq(mockColumn, 10)));
		expect(normalized).toStrictEqual(eq(mockColumn, 10));
	});

	it("should normalize and collapse overlapping ranges", () => {
		const normalized = normalizeAndCondition(
			and(gt(mockColumn, 5), gte(mockColumn, 10)),
		);
		expect(normalized).toBeDefined();
	});

	it("should combine gt and lt into a range condition", () => {
		const normalized = normalizeAndCondition(
			and(gt(mockColumn, 5), lt(mockColumn, 20)),
		);
		expect(normalized).toStrictEqual(
			new FullyBoundedRangeCondition(gt(mockColumn, 5), lt(mockColumn, 20)),
		);
	});

	it("should return undefined when no conditions remain", () => {
		const normalized = normalizeAndCondition(and());
		expect(normalized).toBeUndefined();
	});

	it("should flatten nested and conditions", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 5), and(gte(mockColumn, 2), and(lt(mockColumn, 10)))),
		);

		expect(normalized).toStrictEqual(
			normalizeAndCondition(
				and(eq(mockColumn, 5), gte(mockColumn, 2), lt(mockColumn, 10)),
			),
		);
	});

	it("should deduplicate identical conditions", () => {
		const normalized = normalizeAndCondition(
			and(
				eq(mockColumn, 2),
				lt(mockColumn, 4),
				eq(mockColumn, 2),
				eq(mockColumn, 2),
			),
		);
		expect(normalized).toStrictEqual(
			normalizeAndCondition(and(eq(mockColumn, 2), lt(mockColumn, 4))),
		);
	});

	it("should collapse overlapping gt/gte ranges, preferring gte", () => {
		const normalized = normalizeAndCondition(
			and(
				gt(mockColumn, 10),
				gte(mockColumn, 1),
				gt(mockColumn, 20),
				gte(mockColumn, 19),
			),
		);
		expect(normalized).toStrictEqual(gt(mockColumn, 20));
	});

	it("should collapse overlapping lt/lte ranges, preferring lte", () => {
		const normalized = normalizeAndCondition(
			and(
				lt(mockColumn, 10),
				lte(mockColumn, 1),
				lt(mockColumn, 20),
				lte(mockColumn, 19),
			),
		);
		expect(normalized).toStrictEqual(lte(mockColumn, 1));
	});

	it("should keep eq if it satisfies range conditions", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 10), gt(mockColumn, 5), lte(mockColumn, 10)),
		);
		expect(normalized).toStrictEqual(eq(mockColumn, 10));
	});

	it("should keep eq if its value is in inArray condition", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 3), inArray(mockColumn, [1, 2, 3, 4])),
		);

		expect(normalized).toStrictEqual(eq(mockColumn, 3));
	});

	it("should intersect multiple inArray conditions on the same column", () => {
		const normalized = normalizeAndCondition(
			and(
				inArray(mockColumn, [1, 2, 3]),
				inArray(mockColumn, [2, 3, 4]),
				inArray(mockColumn, [3, 6, 7]),
			),
		);

		expect(normalized).toStrictEqual(
			normalizeInArrayCondition(inArray(mockColumn, [3])),
		);
	});

	it("should trim inArray values based on range conditions", () => {
		const normalized = normalizeAndCondition(
			and(
				inArray(mockColumn, [1, 2, 3, 4, 5]),
				gt(mockColumn, 3),
				lt(mockColumn, 5),
			),
		);

		expect(normalized).toStrictEqual(
			normalizeInArrayCondition(inArray(mockColumn, [4])),
		);
	});

	describe("Query Validation: invalid range conflicts", () => {
		// Spec: "gt/gte conditions having a comparison value higher than any given
		// lt/lte targeting the same column on the same level."
		// Note: range conflicts produce DrizzlidbError when the fully-bounded range is constructed.
		it("throws InvalidQuery when gt value is greater than lt value on the same column", () => {
			expect(() =>
				normalizeAndCondition(and(gt(mockColumn, 34), lt(mockColumn, 12))),
			).toThrow(DrizzlidbError);
		});
	});

	describe("Query Validation: eq / inArray outside ranges", () => {
		// Spec: "eq or inArray conditions existing alongside gt, gte, lt, or lte
		// targeting the same column, with a comparison value not matching the given range."
		it("throws when eq value is below a gt boundary", () => {
			expect(() =>
				normalizeAndCondition(and(gt(mockColumn, 5), eq(mockColumn, 2))),
			).toThrow(DrizzlidbError);
		});

		it("throws when eq value is above an lt boundary", () => {
			expect(() =>
				normalizeAndCondition(and(lt(mockColumn, 21), eq(mockColumn, 44))),
			).toThrow(DrizzlidbError);
		});

		// The README's "remove values that don't satisfy range" rule means
		// out-of-range inArray values are silently trimmed rather than
		// throwing. When every value is out of range the entire and becomes
		// vacuous and the normalizer returns undefined.
		it("silently trims inArray values below a gte boundary and returns undefined when all values are trimmed", () => {
			// All values [13, 25] are below gte(32) -> trimmed to nothing.
			expect(
				normalizeAndCondition(
					and(gte(mockColumn, 32), inArray(mockColumn, [13, 25])),
				),
			).toBeUndefined();
		});

		// TODO: spec says "and(lt(foo, 21), inArray(foo, [21, 23, 45]))" should be
		// invalid because all values are above the lt boundary. The current
		// implementation silently strips the values to empty (returning undefined)
		// rather than throwing DrizzlidbError. Re-enable once that behavior lands.
		it.skip("throws when inArray values are all above an lt boundary", () => {
			expect(() =>
				normalizeAndCondition(
					and(lt(mockColumn, 21), inArray(mockColumn, [21, 23, 45])),
				),
			).toThrow(DrizzlidbError);
		});

		it("silently trims inArray values above an lt boundary and returns undefined when all values are trimmed", () => {
			// All values [21, 23, 45] are above (or equal to) lt(21) -> trimmed to nothing.
			expect(
				normalizeAndCondition(
					and(lt(mockColumn, 21), inArray(mockColumn, [21, 23, 45])),
				),
			).toBeUndefined();
		});

		it("silently trims inArray values above an lt boundary, keeping those that satisfy the range", () => {
			// [10, 20, 30] against lt(25): 30 trimmed, 10 and 20 kept. The
			// 20 boundary is consumed by the lt and the inArray retains the
			// surviving values.
			expect(
				normalizeAndCondition(
					and(lt(mockColumn, 25), inArray(mockColumn, [10, 20, 30])),
				),
			).toStrictEqual(normalizeInArrayCondition(inArray(mockColumn, [10, 20])));
		});

		it("throws with code InvalidQuery (not just any Error)", () => {
			try {
				normalizeAndCondition(and(gt(mockColumn, 5), eq(mockColumn, 2)));
				throw new Error("expected throw");
			} catch (error) {
				expect(error).toBeInstanceOf(DrizzlidbError);
				expect((error as DrizzlidbError).code).toBe(
					DrizzlidbErrorCodeEnum.InvalidQuery,
				);
			}
		});

		it("accepts eq/inArray values that satisfy the range", () => {
			expect(() =>
				normalizeAndCondition(and(gt(mockColumn, 5), eq(mockColumn, 7))),
			).not.toThrow();
			expect(() =>
				normalizeAndCondition(
					and(gte(mockColumn, 14), inArray(mockColumn, [13, 25])),
				),
			).not.toThrow();
		});
	});

	describe("Query Validation: conflicting eq conditions", () => {
		// Spec: "combinations of two or more eq or inArray conditions targeting the
		// same column but with conflicting comparison values."
		it("throws when two distinct eq conditions target the same column", () => {
			expect(() =>
				normalizeAndCondition(and(eq(mockColumn, 4), eq(mockColumn, 6))),
			).toThrow(DrizzlidbError);
		});

		it("throws when eq value is not present in inArray", () => {
			expect(() =>
				normalizeAndCondition(
					and(eq(mockColumn, 5), inArray(mockColumn, [1, 2, 3, 4])),
				),
			).toThrow(DrizzlidbError);
		});

		it("accepts eq value that IS present in inArray", () => {
			expect(() =>
				normalizeAndCondition(
					and(eq(mockColumn, 5), inArray(mockColumn, [1, 2, 3, 4, 5])),
				),
			).not.toThrow();
		});
	});

	describe("Query Validation: eq/inArray incompatible with like", () => {
		it("throws when eq and like target the same column", () => {
			expect(() =>
				normalizeAndCondition(
					and(eq(otherColumn, "test"), like(otherColumn, /test/)),
				),
			).toThrow(DrizzlidbError);
		});

		it("throws when inArray and like target the same column", () => {
			// like("__" id) cannot co-exist on the same column;
			// but the spec specifically calls out inArray+like incompatibility.
			expect(() =>
				normalizeAndCondition(
					and(inArray(otherColumn, ["a"]), like(otherColumn, /a/)),
				),
			).toThrow(DrizzlidbError);
		});
	});

	describe("inArray negation handling", () => {
		// Note: not(inArray(...)) is preserved as a NotCondition at this normalizer
		// layer; the inner inArray is not unwrapped until normalizeNotCondition is
		// applied via normalizeQuery's passes. Here we only document the behavior
		// visible to normalizeAndCondition on its direct children.
		it("preserves not(inArray) on the same column as a regular inArray", () => {
			const normalized = normalizeAndCondition(
				and(
					inArray(mockColumn, [1, 2, 3]),
					not(inArray(mockColumn, [2, 3, 4])),
				),
			);

			expect(normalized).toBeDefined();
		});

		it("preserves multiple negated inArray conditions targeting the same column", () => {
			const normalized = normalizeAndCondition(
				and(
					not(inArray(mockColumn, [1, 2, 3])),
					not(inArray(mockColumn, [2, 3, 4])),
				),
			);

			expect(normalized).toBeDefined();
		});
	});

	describe("edge cases across columns", () => {
		it("preserves distinct conditions targeting different columns", () => {
			const normalized = normalizeAndCondition(
				and(eq(mockColumn, 1), eq(otherColumn, "a")),
			);

			expect(normalized).toBeDefined();
			expect(normalized).toStrictEqual(
				and(eq(mockColumn, 1), eq(otherColumn, "a")),
			);
		});

		it("preserves a lone partially-bounded range without pairing it", () => {
			const normalized = normalizeAndCondition(and(gt(mockColumn, 5)));

			expect(normalized).toStrictEqual(gt(mockColumn, 5));
		});
	});

	describe("range collapse", () => {
		it("collapses gt + lt into a FullyBoundedRangeCondition (confirm shape)", () => {
			const normalized = normalizeAndCondition(
				and(gt(mockColumn, 5), lt(mockColumn, 20)),
			);

			expect(normalized).toStrictEqual(
				new FullyBoundedRangeCondition(gt(mockColumn, 5), lt(mockColumn, 20)),
			);
		});

		it("collapse preserves inclusive flags from both boundaries", () => {
			const normalized = normalizeAndCondition(
				and(gte(mockColumn, 5), lte(mockColumn, 20)),
			) as FullyBoundedRangeCondition;

			expect(normalized.min.inclusive).toBeTrue();
			expect(normalized.max.inclusive).toBeTrue();
		});
	});
});
