// biome-ignore-all lint/style/noNonNullAssertion: <These will not be nullish>
import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import { QueryConditionMethods } from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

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
});
