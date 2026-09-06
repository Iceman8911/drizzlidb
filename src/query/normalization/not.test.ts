/** biome-ignore-all lint/style/noNonNullAssertion: <I know what I'm doing> */
import { describe, expect, it } from "bun:test";
import { number, serial, string } from "../../column";
import { createTable } from "../../table";
import {
	CustomCondition,
	type GreaterThanCondition,
	type InArrayCondition,
	type IsNullCondition,
	type LikeCondition,
	type OrCondition,
	QueryConditionMethods,
	RangeCondition,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const TestTable = createTable(
	"test",
	{
		id: serial(),
		optional: string().nullable(),
		other: number(),
		string: string(),
		value: number(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

const mockColumn = TestTable.columns.value;
const otherColumn = TestTable.columns.other;
const optionalColumn = TestTable.columns.optional;
const stringColumn = TestTable.columns.string;

const {
	and,
	custom,
	eq,
	gt,
	gte,
	inArray,
	ilike,
	isNull,
	like,
	lt,
	lte,
	not,
	or,
} = QueryConditionMethods;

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
		const notLike = normalizeNotCondition(not(like(stringColumn, /foo/)));
		const notIlike = normalizeNotCondition(not(ilike(stringColumn, /foo/i)));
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

	it("should toggle the negation flag in `custom`", () => {
		const isEven = custom(mockColumn, (v) => (v as number) % 2 === 0);
		const notCustom = normalizeNotCondition(not(isEven));

		expect(notCustom).toBeInstanceOf(CustomCondition);
		expect((notCustom as CustomCondition).negated).toBeTrue();
		expect((notCustom as CustomCondition).eval(2)).toBeFalse();
		expect((notCustom as CustomCondition).eval(1)).toBeTrue();

		// Double negation restores the original non-negated state
		const customAgain = normalizeNotCondition(
			not(notCustom!),
		) as CustomCondition;
		expect(customAgain.negated).toBeFalse();
		expect(customAgain.eval(2)).toBeTrue();
		expect(customAgain.eval(1)).toBeFalse();
	});

	it("should push `not` down through `and` for `custom` (De Morgan with a custom predicate)", () => {
		const isEven = custom(mockColumn, (v) => (v as number) % 2 === 0);
		const normalized = normalizeNotCondition(
			not(and(isEven, eq(otherColumn, 1))),
		) as OrCondition;

		// `not(and(isEven, eq(c, 1)))` -> `or(not(isEven), not(eq(c, 1)))`,
		// with `not(eq)` normalizing to `or(gt, lt)` which then gets flattened into the parent `or`
		expect(normalized.type).toBe("or");

		const children = [...normalized.conditions_.values()];
		expect(children).toHaveLength(3);

		const notIsEven = children.find(
			(condition) => condition.type === "custom",
		) as CustomCondition;
		expect(notIsEven.negated).toBeTrue();
		expect(notIsEven.eval(2)).toBeFalse();
		expect(notIsEven.eval(1)).toBeTrue();

		// The negated equality decomposed into its complementary `gt`/`lt` bounds on the other column
		expect(children.map((condition) => condition.type)).toContain("gt");
		expect(children.map((condition) => condition.type)).toContain("lt");
		const notEqGt = children.find(
			(condition) => condition.type === "gt",
		) as GreaterThanCondition;
		expect(notEqGt.columnLike_).toBe(otherColumn);
	});

	it("should produce distinct ids for negated vs non-negated `like`/`inArray` conditions (id-collision regression)", () => {
		const likeRegex = like(stringColumn, /foo/);
		expect((likeRegex as LikeCondition).id).not.toBe(
			normalizeNotCondition(not(likeRegex))?.id,
		);

		const arr = inArray(stringColumn, ["1", "2", "3"]);
		expect(arr.id).not.toBe(normalizeNotCondition(not(arr))?.id);
	});

	it("should support `isNull` and normalize `not(isNull())` via the internal negated flag", () => {
		const isNullCondition = isNull(optionalColumn);

		// Direct semantics
		expect(isNullCondition.eval(null)).toBeTrue();
		expect(isNullCondition.eval("a")).toBeFalse();

		// isNull is itself negatable via not()
		const isNotNull = normalizeNotCondition(not(isNull(optionalColumn)))!;

		expect((isNotNull as IsNullCondition).negated).toBeTrue();
		expect((isNotNull as IsNullCondition).eval(null)).toBeFalse();
		expect((isNotNull as IsNullCondition).eval("a")).toBeTrue();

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
			const range = new RangeCondition(gt(mockColumn, 5), lt(mockColumn, 10));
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
			const normalized = normalizeNotCondition(not(range as RangeCondition));

			expect(normalized?.type).toBe("or");
		});
	});

	describe("isNull composition", () => {
		it("double negation of isNull restores the original non-negated state", () => {
			const normalized = normalizeNotCondition(
				not(not(isNull(optionalColumn))),
			);

			expect((normalized as IsNullCondition).negated).toBeFalse();
			expect((normalized as IsNullCondition).eval(null)).toBeTrue();
			expect((normalized as IsNullCondition).eval("a")).toBeFalse();
		});

		it("isNull composed with eq on a different column normalizes without throwing", () => {
			// Cross-column composition: isNull(optional) and eq(other, 1).
			const normalized = normalizeAndCondition(
				and(isNull(optionalColumn), eq(otherColumn, 1)),
			);

			expect(normalized).toBeDefined();
		});

		// `or(isNull(c), not(isNull(c)))` is a logical tautology (matches all rows).
		// The spec doesn't specify how that should simplify. Document current behavior.
		it("or(isNull(c), not(isNull(c))) is preserved without throwing (tautology left to a future optimiser)", () => {
			const normalized = normalizeOrCondition(
				or(isNull(optionalColumn), not(isNull(optionalColumn))),
			);

			expect(normalized).toBeDefined();
		});
	});
});
