/** biome-ignore-all lint/style/noNonNullAssertion: <I know what I'm doing> */
import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import {
	type InArrayCondition,
	type LikeCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

const { and, eq, gt, gte, inArray, ilike, like, lt, lte, not, or } =
	QueryConditionMethods;

describe(normalizeNotCondition.name, () => {
	it("should remove redundant negation", () => {
		const normalized = normalizeNotCondition(not(not(eq(mockColumn, 10))));
		const normalized2 = normalizeNotCondition(
			not(not(not(not(not(eq(mockColumn, 10)))))),
		);

		expect(normalized).toStrictEqual(eq(mockColumn, 10));
		expect(normalized2).toStrictEqual(
			normalizeNotCondition(not(eq(mockColumn, 10))),
		);
	});

	it("should invert equality into `or(gt, lt)`", () => {
		const normalized = normalizeNotCondition(not(eq(mockColumn, 10)));

		expect(normalized).toStrictEqual(
			or(gt(mockColumn, 10), lt(mockColumn, 10)),
		);
	});

	it("should invert `gt` into `lte`", () => {
		const normalized = normalizeNotCondition(not(gt(mockColumn, 5)));
		expect(normalized).toStrictEqual(lte(mockColumn, 5));
	});

	it("should invert `gte` into `lt`", () => {
		const normalized = normalizeNotCondition(not(gte(mockColumn, 5)));
		expect(normalized).toStrictEqual(lt(mockColumn, 5));
	});

	it("should invert `lt` into `gte`", () => {
		const normalized = normalizeNotCondition(not(lt(mockColumn, 5)));
		expect(normalized).toStrictEqual(gte(mockColumn, 5));
	});

	it("should invert `lte` into `gt`", () => {
		const normalized = normalizeNotCondition(not(lte(mockColumn, 5)));
		expect(normalized).toStrictEqual(gt(mockColumn, 5));
	});

	it("should push `not` down through `and` using De Morgan (`not(and(A, B))` -> `or(not(A), not(B))`)", () => {
		const normalized = normalizeNotCondition(
			not(and(eq(mockColumn, 10), gt(mockColumn, 5))),
		);
		expect(normalized).toStrictEqual(
			normalizeOrCondition(
				or(
					normalizeNotCondition(not(eq(mockColumn, 10)))!,
					normalizeNotCondition(not(gt(mockColumn, 5)))!,
				),
			),
		);
	});

	it("should push `not` down through `or` using De Morgan (`not(or(A, B))` -> `and(not(A), not(B))`)", () => {
		const normalized = normalizeNotCondition(
			not(or(eq(mockColumn, 10), gt(mockColumn, 5))),
		);
		expect(normalized).toStrictEqual(
			normalizeAndCondition(
				and(
					normalizeNotCondition(not(eq(mockColumn, 10)))!,
					normalizeNotCondition(not(gt(mockColumn, 5)))!,
				),
			),
		);
	});

	it("should toggle a negation flag in `like`, `ilike`, and `inArray`", () => {
		const notLike = normalizeNotCondition(not(like(mockColumn, /foo/)));
		const notIlike = normalizeNotCondition(not(ilike(mockColumn, /foo/i)));
		const notInArray = normalizeNotCondition(
			not(inArray(mockColumn, [1, 2, 3])),
		);

		if (!notLike || !notIlike || !notInArray) throw "";

		expect((notLike as LikeCondition).negated).toBeTrue();
		expect((notIlike as LikeCondition).negated).toBeTrue();
		expect((notInArray as InArrayCondition).negated).toBeTrue();

		expect(
			(normalizeNotCondition(not(notLike)) as LikeCondition).negated,
		).toBeFalse();
		expect(
			(normalizeNotCondition(not(notIlike)) as LikeCondition).negated,
		).toBeFalse();
		expect(
			(normalizeNotCondition(not(notInArray)) as InArrayCondition).negated,
		).toBeFalse();
	});
});
