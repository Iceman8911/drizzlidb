/** biome-ignore-all lint/style/noNonNullAssertion: <I know what I'm doing> */
import { describe, expect, it } from "bun:test";
import { array, number, serial } from "../../column";
import { createTable } from "../../table";
import {
	type AndCondition,
	HasBetweenCondition,
	HasCondition,
	HasGreaterThanCondition,
	HasLessThanCondition,
	type OrCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeQuery } from "./normalizer";
import { normalizeNotCondition } from "./not";
import { normalizeOrCondition } from "./or";

const TestTable = createTable(
	"test",
	{
		id: serial(),
		other: number(),
		tags: array(),
		value: number(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

const mockColumn = TestTable.columns.value;
const tagsColumn = TestTable.columns.tags;

const {
	and,
	eq,
	gt,
	has,
	hasAll,
	hasAny,
	hasBetween,
	hasGt,
	hasGte,
	hasLt,
	hasLte,
	inArray,
	not,
	or,
} = QueryConditionMethods;

describe("has conditions", () => {
	it("should pass through `normalizeQuery` untouched", () => {
		const normalized = normalizeQuery(has(tagsColumn, "x"));

		expect(normalized).toBeInstanceOf(HasCondition);
		expect(normalized?.id).toBe(has(tagsColumn, "x").id);
	});

	it("should pass through an `and` of `has` conditions unchanged", () => {
		const query = and(has(tagsColumn, "a"), has(tagsColumn, "b"));

		const normalized = normalizeAndCondition(query) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"has",
			"has",
		]);
		expect(normalized.id).toBe(query.id);
	});

	it("should pass through an `or` of `has` conditions unchanged", () => {
		const query = or(has(tagsColumn, "a"), has(tagsColumn, "b"));

		const normalized = normalizeOrCondition(query) as OrCondition;

		expect(normalized.type).toBe("or");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"has",
			"has",
		]);
		expect(normalized.id).toBe(query.id);
	});

	it("should not merge `hasGt`/`hasLt` into a plain `range` (per-element semantics)", () => {
		const normalized = normalizeAndCondition(
			and(hasGt(tagsColumn, 5), hasLt(tagsColumn, 20)),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"hasGt",
			"hasLt",
		]);
	});

	it("should not merge a `hasBetween` into a plain `range`", () => {
		const normalized = normalizeAndCondition(
			and(hasBetween(tagsColumn, 5, 20), gt(mockColumn, 0)),
		) as AndCondition;

		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"gt",
			"hasBetween",
		]);
	});

	it("should not narrow `inArray` values against `has` conditions", () => {
		const normalized = normalizeAndCondition(
			and(inArray(mockColumn, [1, 2, 3]), has(tagsColumn, "x")),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"has",
			"inArray",
		]);
	});

	it("should not narrow `has` conditions against plain `gt`/`lt` on a different column", () => {
		const normalized = normalizeAndCondition(
			and(has(tagsColumn, "x"), gt(mockColumn, 3)),
		) as AndCondition;

		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"gt",
			"has",
		]);
	});

	it("should not let an `eq`/`gt` on a DIFFERENT column take over `has` conditions (cross-column sibling isolation)", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 1), has(tagsColumn, 1)),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"eq",
			"has",
		]);
	});

	it("should keep `hasAny`'s `or` nested inside an `and`", () => {
		const normalizedAny = normalizeAndCondition(
			and(hasAny(tagsColumn, ["a", "b"]), eq(mockColumn, 1)),
		) as AndCondition;

		expect(normalizedAny.type).toBe("and");
		expect([...normalizedAny.conditions_.values()].map((c) => c.type)).toEqual([
			"or",
			"eq",
		]);
	});

	it("should flatten `hasAll`'s `and` into the parent `and`", () => {
		const normalized = normalizeAndCondition(
			and(hasAll(tagsColumn, ["a", "b"]), eq(mockColumn, 1)),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"eq",
			"has",
			"has",
		]);
	});

	it("should not treat `hasAny`'s `or` as an erroneously nested `or`", () => {
		const normalized = normalizeOrCondition(
			or(hasAny(tagsColumn, ["a", "b"]), eq(mockColumn, 1)),
		) as OrCondition;

		expect(normalized.type).toBe("or");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"eq",
			"has",
			"has",
		]);
	});

	it("should remove the wrapper when negating a single `has`", () => {
		const normalized = normalizeNotCondition(not(has(tagsColumn, "a")));

		expect(normalized).toBeInstanceOf(HasCondition);
		expect((normalized as HasCondition).negated).toBeTrue();
		expect(normalized?.id).toBe(new HasCondition(tagsColumn, "a", true).id);
	});

	it("should remove the wrapper when negating `hasGt`/`hasLt`", () => {
		const notHasGt = normalizeNotCondition(
			not(hasGt(tagsColumn, 5)),
		) as HasGreaterThanCondition;
		const notHasLt = normalizeNotCondition(
			not(hasLt(tagsColumn, 5)),
		) as HasLessThanCondition;

		expect(notHasGt).toBeInstanceOf(HasGreaterThanCondition);
		expect(notHasGt.negated).toBeTrue();
		expect(notHasGt.inclusive_).toBeFalse();
		expect(notHasGt.id).toBe(
			new HasGreaterThanCondition(tagsColumn, 5, false, true).id,
		);

		expect(notHasLt).toBeInstanceOf(HasLessThanCondition);
		expect(notHasLt.negated).toBeTrue();
		expect(notHasLt.inclusive_).toBeFalse();
		expect(notHasLt.id).toBe(
			new HasLessThanCondition(tagsColumn, 5, false, true).id,
		);
	});

	it("should remove the wrapper when negating `hasBetween`", () => {
		const normalized = normalizeNotCondition(
			not(hasBetween(tagsColumn, 5, 10)),
		) as HasBetweenCondition;

		expect(normalized).toBeInstanceOf(HasBetweenCondition);
		expect(normalized.negated).toBeTrue();
		expect(normalized.min_.value_).toBe(5);
		expect(normalized.min_.inclusive_).toBeTrue();
		expect(normalized.max_.value_).toBe(10);
		expect(normalized.max_.inclusive_).toBeTrue();
		expect(normalized.id).toBe(
			new HasBetweenCondition(
				hasGte(tagsColumn, 5),
				hasLte(tagsColumn, 10),
				true,
			).id,
		);
	});

	it("should restore non-negated when flag-toggling twice", () => {
		const negated = normalizeNotCondition(
			not(has(tagsColumn, "a")),
		) as HasCondition;
		const restored = normalizeNotCondition(not(negated)) as HasCondition;

		expect(restored).toBeInstanceOf(HasCondition);
		expect(restored.negated).toBeFalse();
		expect(restored.id).toBe(has(tagsColumn, "a").id);
	});

	it("should produce distinct ids for negated vs non-negated has-family conditions (id-collision regression)", () => {
		const pairs: ReadonlyArray<[string, string]> = [
			[
				new HasCondition(tagsColumn, "a", true).id,
				new HasCondition(tagsColumn, "a", false).id,
			],
			[
				new HasGreaterThanCondition(tagsColumn, 5, false, true).id,
				new HasGreaterThanCondition(tagsColumn, 5, false, false).id,
			],
			[
				new HasLessThanCondition(tagsColumn, 5, false, true).id,
				new HasLessThanCondition(tagsColumn, 5, false, false).id,
			],
			[
				normalizeNotCondition(not(hasBetween(tagsColumn, 5, 10)))?.id ?? "",
				hasBetween(tagsColumn, 5, 10).id,
			],
		];

		for (const [negatedId, regularId] of pairs) {
			expect(negatedId).not.toBe(regularId);
		}
	});

	it("should distinguish `has` from `not(has)` inside a logical comparison (id-collision regression)", () => {
		const hasCondition = has(tagsColumn, "a");
		const notHasCondition = not(hasCondition);

		expect(hasCondition.id).not.toBe(
			normalizeNotCondition(notHasCondition)?.id,
		);

		const normalized = normalizeAndCondition(
			and(hasCondition, notHasCondition),
		) as AndCondition;

		expect(normalized.type).toBe("and");

		const conditions = [
			...normalized.conditions_.values(),
		] as ReadonlyArray<HasCondition>;

		expect(conditions.length).toBe(2);
		expect(conditions[0]?.negated).toBeTrue();
		expect(conditions[1]?.negated).toBeFalse();
		expect(conditions[0]?.id).not.toBe(conditions[1]?.id);
	});

	it("should let `has` participate in De Morgan pushdown with negated flags", () => {
		const normalized = normalizeNotCondition(
			not(and(has(tagsColumn, "a"), eq(mockColumn, 1))),
		) as OrCondition;

		const conditions = [...normalized.conditions_.values()];

		expect(normalized.type).toBe("or");
		expect(conditions.map((c) => c.type)).toEqual(["gt", "has", "lt"]);
		expect((conditions[1] as HasCondition).negated).toBeTrue();
	});

	it("should let `hasBetween` participate in De Morgan pushdown", () => {
		const normalized = normalizeNotCondition(
			not(and(hasBetween(tagsColumn, 5, 10), eq(mockColumn, 1))),
		) as OrCondition;

		const conditions = [...normalized.conditions_.values()];

		expect(normalized.type).toBe("or");
		expect(conditions.map((c) => c.type)).toEqual(["gt", "hasBetween", "lt"]);
		expect((conditions[1] as HasBetweenCondition).negated).toBeTrue();
	});

	it("should leave `has` conditions untouched inside an `and(not(has(...)))`", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 1), not(has(tagsColumn, "a"))),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"has",
			"eq",
		]);
	});

	it("should not let standalone `has` siblings hit `fromNever` in `normalizeOtherRelevantConditions`", () => {
		const normalized = normalizeAndCondition(
			and(has(tagsColumn, "a"), hasGt(tagsColumn, 5)),
		) as AndCondition;

		expect(normalized.type).toBe("and");
		expect([...normalized.conditions_.values()].map((c) => c.type)).toEqual([
			"has",
			"hasGt",
		]);
	});
});
