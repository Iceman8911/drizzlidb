/** biome-ignore-all lint/style/noNonNullAssertion: <I know what I'm doing> */
import { describe, expect, it } from "bun:test";
import { number, serial } from "../../column";
import { createTable } from "../../table";
import {
	FullyBoundedRangeCondition,
	type InArrayCondition,
	type IsNullCondition,
	type LikeCondition,
	type OrCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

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

const { and, eq, gt, gte, inArray, ilike, isNull, like, lt, lte, not, or } =
	QueryConditionMethods;

describe(normalizeNotCondition.name, () => {
	it("should remove redundant negation", () => {
		const normalized = normalizeNotCondition(not(not(eq(mockColumn, 10))));
		const normalized2 = normalizeNotCondition(
			not(not(not(not(not(eq(mockColumn, 10)))))),
		);

		expect(normalized?.id).toBe(eq(mockColumn, 10).id);
		expect(normalized2?.id).toBe(
			normalizeNotCondition(not(eq(mockColumn, 10)))?.id,
		);
	});

	it("should invert equality into `or(gt, lt)`", () => {
		const normalized = normalizeNotCondition(not(eq(mockColumn, 10)));

		expect(normalized?.id).toBe(or(gt(mockColumn, 10), lt(mockColumn, 10)).id);
	});

	it("should invert `gt` into `lte`", () => {
		const normalized = normalizeNotCondition(not(gt(mockColumn, 5)));
		expect(normalized?.id).toBe(lte(mockColumn, 5).id);
	});

	it("should invert `gte` into `lt`", () => {
		const normalized = normalizeNotCondition(not(gte(mockColumn, 5)));
		expect(normalized?.id).toBe(lt(mockColumn, 5).id);
	});

	it("should invert `lt` into `gte`", () => {
		const normalized = normalizeNotCondition(not(lt(mockColumn, 5)));
		expect(normalized?.id).toBe(gte(mockColumn, 5).id);
	});

	it("should invert `lte` into `gt`", () => {
		const normalized = normalizeNotCondition(not(lte(mockColumn, 5)));
		expect(normalized?.id).toBe(gt(mockColumn, 5).id);
	});

	it("should push `not` down through `and` using De Morgan (`not(and(A, B))` -> `or(not(A), not(B))`)", () => {
		const normalized = normalizeNotCondition(
			not(and(eq(mockColumn, 10), gt(mockColumn, 5))),
		);
		expect(normalized?.id).toBe(
			normalizeOrCondition(
				or(
					normalizeNotCondition(not(eq(mockColumn, 10)))!,
					normalizeNotCondition(not(gt(mockColumn, 5)))!,
				),
			)?.id,
		);
	});

	it("should push `not` down through `or` using De Morgan (`not(or(A, B))` -> `and(not(A), not(B))`)", () => {
		const normalized = normalizeNotCondition(
			not(or(eq(mockColumn, 10), gt(mockColumn, 5))),
		);
		expect(normalized?.id).toBe(
			normalizeAndCondition(
				and(
					normalizeNotCondition(not(eq(mockColumn, 10)))!,
					normalizeNotCondition(not(gt(mockColumn, 5)))!,
				),
			)?.id,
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

	it("should produce distinct ids for negated vs non-negated `like`/`inArray` conditions (id-collision regression)", () => {
		const likeRegex = like(mockColumn, /foo/);
		expect((likeRegex as LikeCondition).id).not.toBe(
			normalizeNotCondition(not(likeRegex))?.id,
		);

		const arr = inArray(mockColumn, [1, 2, 3]);
		expect(arr.id).not.toBe(normalizeNotCondition(not(arr))?.id);
	});

	it("should support `isNull` and normalize `not(isNull())` via the internal negated flag", () => {
		const isNullCondition = isNull(mockColumn);

		// Direct semantics
		expect(isNullCondition.eval(null)).toBeTrue();
		expect(isNullCondition.eval(5)).toBeFalse();

		// isNull is itself negatable via not()
		const isNotNull = normalizeNotCondition(not(isNull(mockColumn)))!;

		expect((isNotNull as IsNullCondition).negated).toBeTrue();
		expect((isNotNull as IsNullCondition).eval(null)).toBeFalse();
		expect((isNotNull as IsNullCondition).eval(5)).toBeTrue();

		// Double negation restores non-negated
		const isNullAgain = normalizeNotCondition(not(isNotNull))!;
		expect((isNullAgain as IsNullCondition).negated).toBeFalse();
	});

	describe("deeply nested not cycles", () => {
		// Spec: "not(not(not(eq(foo, 1)))) -> not(eq(foo, 1))",
		// which itself normalizes to or(gt(foo, 1), lt(foo, 1)).
		it("collapses triple-nested not to the negated inner condition", () => {
			const normalized = normalizeNotCondition(
				not(not(not(eq(mockColumn, 1)))),
			);

			expect(normalized?.id).toBe(
				normalizeOrCondition(or(gt(mockColumn, 1), lt(mockColumn, 1)))?.id,
			);
		});

		it("collapses quadruple-nested not back to the original positive condition", () => {
			// Spec: even-depth negation cancels out.
			const normalized = normalizeNotCondition(
				not(not(not(not(eq(mockColumn, 1))))),
			);

			expect(normalized?.id).toBe(eq(mockColumn, 1).id);
		});

		it("collapses the spec's 6-deep example back to the original", () => {
			// Spec: "not(not(not(not(not(not(eq(foo, 1))))))) -> eq(foo, 1)".
			const normalized = normalizeNotCondition(
				not(not(not(not(not(not(eq(mockColumn, 1))))))),
			);

			expect(normalized?.id).toBe(eq(mockColumn, 1).id);
		});
	});

	describe("not over a fully-bounded range", () => {
		it("flattens via asBoundedAnd into an or of negated boundaries", () => {
			// not(range(c, gt, lt)) == not(and(gt, lt)) == or(not(gt), not(lt))
			// Given gt(c, 5) exclusive + lt(c, 10) exclusive:
			//   not(gt(c, 5)) -> lte(c, 5)
			//   not(lt(c, 10)) -> gte(c, 10)
			// Result should be an or of complementary ends.
			const range = new FullyBoundedRangeCondition(
				gt(mockColumn, 5),
				lt(mockColumn, 10),
			);
			const normalized = normalizeNotCondition(not(range)) as OrCondition;

			expect(normalized.type).toBe("or");
			const children = [...normalized.conditions_.values()].map((c) => c.type);
			expect(children).toContain("lt");
			expect(children).toContain("gt");
		});

		it("works when range was constructed via and-normalization (integration with asBoundedAnd)", () => {
			// End-to-end: build a real range via the and normalizer, then negate it.
			const range = normalizeAndCondition(
				and(gt(mockColumn, 5), lt(mockColumn, 10)),
			);

			expect(range?.type).toBe("range");
			const normalized = normalizeNotCondition(
				not(range as FullyBoundedRangeCondition),
			);

			expect(normalized?.type).toBe("or");
		});
	});

	describe("isNull composition", () => {
		it("double negation of isNull restores the original non-negated state", () => {
			const normalized = normalizeNotCondition(not(not(isNull(mockColumn))));

			expect((normalized as IsNullCondition).negated).toBeFalse();
			expect((normalized as IsNullCondition).eval(null)).toBeTrue();
			expect((normalized as IsNullCondition).eval(5)).toBeFalse();
		});

		it("isNull composed with eq on a different column normalizes without throwing", () => {
			// Cross-column composition: isNull(foo) and eq(bar, 1).
			const normalized = normalizeAndCondition(
				and(isNull(mockColumn), eq(otherColumn, 1)),
			);

			expect(normalized).toBeDefined();
		});

		// `or(isNull(c), not(isNull(c)))` is a logical tautology (matches all rows).
		// The spec doesn't specify how that should simplify. Document current behavior.
		it("or(isNull(c), not(isNull(c))) is preserved without throwing (tautology left to a future optimiser)", () => {
			const normalized = normalizeOrCondition(
				or(isNull(mockColumn), not(isNull(mockColumn))),
			);

			expect(normalized).toBeDefined();
		});
	});
});
