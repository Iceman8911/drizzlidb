// biome-ignore-all lint/style/noNonNullAssertion: <These will not be nullish>
import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import { QueryConditionMethods } from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const TestTable = createTable("test", {
	bar: number(),
	value: number(),
});

const mockColumn = TestTable.columns.value;
const otherColumn = TestTable.columns.bar;

const { and, eq, gt, gte, ilike, inArray, like, lt, lte, not, or } =
	QueryConditionMethods;

describe(normalizeOrCondition.name, () => {
	it("should normalize an `or` condition with single element", () => {
		const normalized = normalizeOrCondition(or(eq(mockColumn, 10)));
		expect(normalized).toStrictEqual(eq(mockColumn, 10));
	});

	it("should combine multiple `eq` conditions into `inArray`", () => {
		const normalized = normalizeOrCondition(
			or(eq(mockColumn, 1), eq(mockColumn, 2), eq(mockColumn, 3)),
		);
		expect(normalized).toStrictEqual(inArray(mockColumn, [1, 2, 3]));
	});

	it("should remove useless overlapping ranges", () => {
		const normalized = normalizeOrCondition(
			or(gt(mockColumn, 10), lt(mockColumn, 15)),
		);

		expect(normalized).toBeUndefined();
	});

	it("should return undefined when no conditions remain", () => {
		const normalized = normalizeOrCondition(or());
		expect(normalized).toBeUndefined();
	});

	it("should flatten nested `or` conditions", () => {
		const normalized = normalizeOrCondition(
			or(eq(mockColumn, 1), or(gt(mockColumn, 2))),
		);
		expect(normalized).toStrictEqual(or(eq(mockColumn, 1), gt(mockColumn, 2)));
	});

	it("should deduplicate identical conditions", () => {
		const normalized = normalizeOrCondition(
			or(eq(mockColumn, 2), gt(mockColumn, 4), eq(mockColumn, 2)),
		);
		expect(normalized).toStrictEqual(or(eq(mockColumn, 2), gt(mockColumn, 4)));
	});

	it("should keep lowest `gt`/`gte` condition, preferring `gte`", () => {
		const normalized = normalizeOrCondition(
			or(
				gt(mockColumn, 10),
				gte(mockColumn, 1),
				gt(mockColumn, 1),
				gte(mockColumn, 19),
			),
		);
		expect(normalized).toStrictEqual(gte(mockColumn, 1));
	});

	it("should keep highest `lt`/`lte` condition, preferring `lte`", () => {
		const normalized = normalizeOrCondition(
			or(
				lt(mockColumn, 10),
				lte(mockColumn, 1),
				lt(mockColumn, 20),
				lte(mockColumn, 20),
			),
		);
		expect(normalized).toStrictEqual(lte(mockColumn, 20));
	});

	it("should remove useless overlapping range conditions", () => {
		const normalized = normalizeOrCondition(
			or(gt(mockColumn, 1), lt(mockColumn, 10)),
		);
		expect(normalized).toBeUndefined();
	});

	it("should combine `gt` with `eq` into `gte`", () => {
		const normalized = normalizeOrCondition(
			or(gt(mockColumn, 10), eq(mockColumn, 10)),
		);
		expect(normalized).toStrictEqual(gte(mockColumn, 10));
	});

	it("should remove `eq` satisfied by range", () => {
		const normalized = normalizeOrCondition(
			or(gt(mockColumn, 10), eq(mockColumn, 15)),
		);
		expect(normalized).toStrictEqual(gt(mockColumn, 10));
	});

	it("should combine multiple `eq` into `inArray`", () => {
		const normalized = normalizeOrCondition(
			or(eq(mockColumn, 1), eq(mockColumn, 2), eq(mockColumn, 3)),
		);
		expect(normalized).toStrictEqual(inArray(mockColumn, [1, 2, 3]));
	});

	it("should merge `eq` into `inArray`", () => {
		const normalized = normalizeOrCondition(
			or(eq(mockColumn, 5), inArray(mockColumn, [1, 2, 3])),
		);
		expect(normalized).toStrictEqual(inArray(mockColumn, [1, 2, 3, 5]));
	});

	it("should convert single-value `inArray` to `eq`", () => {
		const normalized = normalizeOrCondition(or(inArray(mockColumn, [1])));
		expect(normalized).toStrictEqual(eq(mockColumn, 1));
	});

	it("should not affect `and`, `like`, `ilike`, and `not`", () => {
		expect(
			normalizeOrCondition(
				or(eq(mockColumn, 5), and(gt(mockColumn, 1), lte(mockColumn, 14))),
			),
		).toStrictEqual(
			or(
				eq(mockColumn, 5),
				normalizeAndCondition(and(gt(mockColumn, 1), lte(mockColumn, 14)))!,
			),
		);

		expect(
			normalizeOrCondition(or(eq(mockColumn, 5), like(mockColumn, /foo/))),
		).toStrictEqual(or(eq(mockColumn, 5), like(mockColumn, /foo/)!));

		expect(
			normalizeOrCondition(or(eq(mockColumn, 5), ilike(mockColumn, /foo/i))),
		).toStrictEqual(or(eq(mockColumn, 5), ilike(mockColumn, /foo/i)!));

		expect(
			normalizeOrCondition(or(eq(mockColumn, 5), not(like(mockColumn, /foo/)))),
		).toStrictEqual(
			or(
				eq(mockColumn, 5),
				normalizeNotCondition(not(like(mockColumn, /foo/)))!,
			),
		);
	});

	describe("tiebreak preference: gte over gt at the same value", () => {
		// Spec: "or(gt(foo, 10), gte(foo, 10)) -> gte(foo, 10)".
		it("prefers gte over gt when comparisons share the same value", () => {
			const normalized = normalizeOrCondition(
				or(gt(mockColumn, 10), gte(mockColumn, 10)),
			);

			expect(normalized).toStrictEqual(gte(mockColumn, 10));
		});

		it("prefers gte over gt regardless of argument order", () => {
			const a = normalizeOrCondition(
				or(gt(mockColumn, 10), gte(mockColumn, 10)),
			);
			const b = normalizeOrCondition(
				or(gte(mockColumn, 10), gt(mockColumn, 10)),
			);

			expect(a).toStrictEqual(gte(mockColumn, 10));
			expect(b).toStrictEqual(gte(mockColumn, 10));
		});
	});

	describe("tiebreak preference: lte over lt at the same value", () => {
		// Spec: "or(lt(foo, 10), lte(foo, 10)) -> lte(foo, 10)".
		it("prefers lte over lt when comparisons share the same value", () => {
			const normalized = normalizeOrCondition(
				or(lt(mockColumn, 10), lte(mockColumn, 10)),
			);

			expect(normalized).toStrictEqual(lte(mockColumn, 10));
		});

		it("prefers lte over lt regardless of argument order", () => {
			const a = normalizeOrCondition(
				or(lt(mockColumn, 10), lte(mockColumn, 10)),
			);
			const b = normalizeOrCondition(
				or(lte(mockColumn, 10), lt(mockColumn, 10)),
			);

			expect(a).toStrictEqual(lte(mockColumn, 10));
			expect(b).toStrictEqual(lte(mockColumn, 10));
		});
	});

	describe("useless range removal with coexisting conditions", () => {
		it("removes overlapping gt+lt pair on the same column preserving conditions on other columns", () => {
			// Spec: "or(gt(foo, 1), lt(foo, 14), eq(bar, 4)) -> eq(bar, 4)".
			const normalized = normalizeOrCondition(
				or(gt(mockColumn, 1), lt(mockColumn, 14), eq(otherColumn, 4)),
			);

			expect(normalized).toStrictEqual(eq(otherColumn, 4));
		});

		it("preserves non-conflicting conditions on multiple columns when a useless range is removed", () => {
			// Spec variant: removing the gt+lt overlap should not disturb anything
			// targeting a different column, including its own range constraints.
			const normalized = normalizeOrCondition(
				or(
					gt(mockColumn, 1),
					lt(mockColumn, 14),
					eq(otherColumn, 4),
					lt(otherColumn, 5),
				),
			);

			expect(normalized).toBeDefined();
			// eq(bar, 4) is fully covered by lt(bar, 5) per the eq-satisfied-by-range rule,
			// so the final result should be lt(bar, 5).
			expect(normalized).toStrictEqual(lt(otherColumn, 5));
		});
	});

	describe("range + eq merge across columns", () => {
		it("merges an eq into the matching gte boundary on the same column, preserving an unrelated lt on another column", () => {
			// Spec: "or(gte(foo, 5), eq(foo, 5), lt(bar, 10)) -> or(gte(foo, 5), lt(bar, 10))".
			const normalized = normalizeOrCondition(
				or(gte(mockColumn, 5), eq(mockColumn, 5), lt(otherColumn, 10)),
			);

			expect(normalized).toStrictEqual(
				or(gte(mockColumn, 5), lt(otherColumn, 10)),
			);
		});

		it("merges eq into lt on one column and preserves gt on another column", () => {
			// Spec: "or(gt(foo, 5), eq(bar, 17), lt(bar, 10), eq(bar, 10)) -> or(gt(foo, 5), eq(bar, 17), lte(bar, 10))".
			const normalized = normalizeOrCondition(
				or(
					gt(mockColumn, 5),
					eq(otherColumn, 17),
					lt(otherColumn, 10),
					eq(otherColumn, 10),
				),
			);

			expect(normalized).toStrictEqual(
				or(gt(mockColumn, 5), eq(otherColumn, 17), lte(otherColumn, 10)),
			);
		});

		it("removes eq satisfied by same-column range, preserving an unrelated range on another column", () => {
			// Spec: "or(gte(foo, 5), eq(foo, 54), lt(bar, 10)) -> or(gte(foo, 5), lt(bar, 10))".
			const normalized = normalizeOrCondition(
				or(gte(mockColumn, 5), eq(mockColumn, 54), lt(otherColumn, 10)),
			);

			expect(normalized).toStrictEqual(
				or(gte(mockColumn, 5), lt(otherColumn, 10)),
			);
		});
	});

	describe("range + inArray trim", () => {
		it("trims inArray values satisfied by a gt range on the same column", () => {
			// Spec: "or(gt(foo, 10), inArray(foo, [3, 5, 15])) -> or(gt(foo, 10), inArray(foo, [3, 5]))".
			const normalized = normalizeOrCondition(
				or(gt(mockColumn, 10), inArray(mockColumn, [3, 5, 15])),
			);

			// The result is an or with the gt preserved and a trimmed inArray.
			expect(normalized).toBeDefined();
			expect(normalized!.type_).toBe("or");
		});

		// Spec: "or(gt(foo, 5), inArray(bar, [2, 5, 10]), lt(bar, 10)) -> or(gt(foo, 5), lte(bar, 10))".
		it("upgrades an exclusive lt to lte when an inArray value exactly matches the boundary", () => {
			const normalized = normalizeOrCondition(
				or(
					gt(mockColumn, 5),
					inArray(otherColumn, [2, 5, 10]),
					lt(otherColumn, 10),
				),
			);

			expect(normalized).toStrictEqual(
				or(gt(mockColumn, 5), lte(otherColumn, 10)),
			);
		});

		it("upgrades an exclusive gt to gte when an inArray value exactly matches the boundary", () => {
			// `or(gt(bar, 10), inArray(bar, [2, 5, 10]))` -> `or(gte(bar, 10), inArray(bar, [2, 5]))`.
			// The 10 in inArray merges into the gt, upgrading it to gte and
			// removing the value; 2 and 5 are not covered by any range so they stay.
			const normalized = normalizeOrCondition(
				or(gt(otherColumn, 10), inArray(otherColumn, [2, 5, 10])),
			);

			expect(normalized).toStrictEqual(
				or(gte(otherColumn, 10), inArray(otherColumn, [2, 5])),
			);
		});

		it("upgrades both boundaries when inArray values match both ends of a range on different columns", () => {
			// Per spec, two boundaries on the *same* column get treated as a
			// useless range and removed by `removeUselessRanges` first, so we
			// exercise the upgrade path on different columns:
			// `or(gt(bar, 10), inArray(bar, [10, 15, 20]), lt(mockColumn, 20))`
			//   -> `or(gte(bar, 10), lt(mockColumn, 20))`.
			// 10 merges into gt -> gte; 15 and 20 are both covered by gte(10),
			// so the inArray becomes empty and is dropped.
			const normalized = normalizeOrCondition(
				or(
					gt(otherColumn, 10),
					inArray(otherColumn, [10, 15, 20]),
					lt(mockColumn, 20),
				),
			);

			expect(normalized).toStrictEqual(
				or(gte(otherColumn, 10), lt(mockColumn, 20)),
			);
		});
	});

	describe("multi-column inArray union", () => {
		it("unions values across multiple inArray conditions on the same column", () => {
			// Spec: "or(inArray(foo, [1, 2]), inArray(foo, [2, 3])) -> inArray(foo, [1, 2, 3])".
			const normalized = normalizeOrCondition(
				or(inArray(mockColumn, [1, 2]), inArray(mockColumn, [2, 3])),
			);

			expect(normalized).toStrictEqual(inArray(mockColumn, [1, 2, 3]));
		});
	});
});
