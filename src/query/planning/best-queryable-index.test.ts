import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import { createTable } from "@/table";
import {
	EqualityCondition,
	IsNullCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { getBestQueryableIndexForAndCondition } from "./best-queryable-index";

/**
 * Comparison factories (`eq`, `gt`, ...) type-reject nullable columns
 * (`DoesColumnLikeHaveOrderingSemantics`), so nullable-column comparisons here construct
 * condition classes directly — the same shape untyped-API callers produce, which the
 * planner must stay robust for. `isNull` stays factory-built (it accepts nullable columns).
 */

/** Fixture:
 * - `a`, `b`, `d` non-nullable; `nullableB`, `nullableC`, `nullableE` nullable
 * - pk: (id)
 * - uniqAB: unique(a, b)
 * - idxAB: regular(a, b)
 * - idxABC: regular(a, b, nullableC)
 * - idxNullableB: regular(a, nullableB)
 * - idxD: regular(d)
 */
const TestTable = createTable(
	"test",
	{
		a: string(),
		b: string(),
		d: string(),
		id: number(),
		nullableB: string().nullable(),
		nullableC: string().nullable(),
		nullableE: string().nullable(),
	},
	({ a, b, d, id, nullableB, nullableC }, { idx, pk, uniq }) => [
		pk().on(id),
		uniq("uniqAB").on(a, b),
		idx("idxAB").on(a, b),
		idx("idxABC").on(a, b, nullableC),
		idx("idxNullableB").on(a, nullableB),
		idx("idxD").on(d),
	],
);

/** Fixture where the only composite contains a nullable member, so nothing outranks it */
const ExemptionTable = createTable(
	"exemption",
	{
		a: string(),
		id: number(),
		nullableB: string().nullable(),
	},
	({ a, id, nullableB }, { idx, pk }) => [
		pk().on(id),
		idx("idxANullableB").on(a, nullableB),
	],
);

/** A plain `skMap.get(name)` in an assertion can pass vacuously (`undefined === undefined`)
 * when the name is typo'd or the fixture drifts. This throws instead. */
const requireIndex = <TIndex>(
	table: { name: string; skMap: ReadonlyMap<string, TIndex> },
	name: string,
): TIndex => {
	const index = table.skMap.get(name);

	if (!index)
		throw new Error(
			`Fixture error: no index '${name}' on table '${table.name}'`,
		);

	return index;
};

const uniqAB = requireIndex(TestTable, "uniqAB");
const idxD = requireIndex(TestTable, "idxD");
const idxANullableB = requireIndex(ExemptionTable, "idxANullableB");

const { and, eq, gt, inArray, isNull, like } = QueryConditionMethods;

describe(getBestQueryableIndexForAndCondition.name, () => {
	it("prefers the composite absorbing the most conditions (full eq-run point probe)", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(
				eq(TestTable.c.a, "x"),
				eq(TestTable.c.b, "y"),
				eq(TestTable.c.d, "z"),
			),
		);

		expect(result?.index_).toBe(uniqAB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual([
			"eq",
			"eq",
		]);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["eq"]);
		expect(result?.mustScan_).toBeUndefined();
	});

	it("extends the eq-run with at most one rangeish terminator, demoting the rest", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(
				eq(TestTable.c.a, "x"),
				gt(TestTable.c.b, "m"),
				eq(TestTable.c.d, "z"),
			),
		);

		expect(result?.index_).toBe(uniqAB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual([
			"eq",
			"gt",
		]);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["eq"]);
	});

	it("equal-length candidates tie-break by index tier (unique over regular)", () => {
		// Both uniqAB and idxAB absorb [eq a, eq b]; the unique one must win
		const result = getBestQueryableIndexForAndCondition(
			and(eq(TestTable.c.a, "x"), eq(TestTable.c.b, "y")),
		);

		expect(result?.index_).toBe(uniqAB);
	});

	it("nullable member column without a null-excluding condition disqualifies the composite", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(eq(TestTable.c.a, "x"), eq(TestTable.c.d, "z")),
		);

		// idxABC has unconstrained nullable nullableC -> rejected; falls to the best
		// single-column path (uniqAB via eq(a)) with eq(d) as filter
		expect(result?.index_).toBe(uniqAB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual(["eq"]);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["eq"]);
	});

	it("null-excluding sibling condition exempts a nullable member column", () => {
		// `eq(nullableB)` never matches rows absent from the index due to a null, so the
		// composite is safe; it also lands IN the run (position 1), forming a full eq-run
		const result = getBestQueryableIndexForAndCondition(
			and(
				eq(ExemptionTable.c.a, "x"),
				new EqualityCondition(ExemptionTable.c.nullableB, "b"),
			),
		);

		expect(result?.index_).toBe(idxANullableB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual([
			"eq",
			"eq",
		]);
		expect(result?.filterConditions_).toBeEmpty();
	});

	it("negated isNull exempts a nullable member column", () => {
		// `not()` normalizes to the `negated` flag before planning, so this is the shape
		// the planner actually receives
		const result = getBestQueryableIndexForAndCondition(
			and(
				eq(ExemptionTable.c.a, "x"),
				new IsNullCondition(ExemptionTable.c.nullableB, true),
			),
		);

		expect(result?.index_).toBe(idxANullableB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual(["eq"]);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["isNull"]);
		expect(result?.mustScan_).toBeUndefined();
	});

	it("nullable member column without any exemption disqualifies the only candidate", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(eq(ExemptionTable.c.a, "x"), isNull(ExemptionTable.c.nullableB)),
		);

		// idxANullableB rejected (unconstrained nullable member); no other index on
		// either condition's column -> nothing to query on
		expect(result).toBeUndefined();
	});

	it("positive isNull on a member column disqualifies the composite, falling back", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(eq(TestTable.c.a, "x"), isNull(TestTable.c.nullableC)),
		);

		// idxABC disqualified (the rows isNull seeks are absent from it); falls back
		// to eq(a) on uniqAB with isNull as filter
		expect(result?.index_).toBe(uniqAB);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["isNull"]);
	});

	it("null-excluding sibling past the range terminator still exempts (range entry point)", () => {
		// From gt(a): run is [gt(a)] (range terminates); eq(nullableB) past the
		// terminator is not in the run but still exempts nullableB in the sweep
		const result = getBestQueryableIndexForAndCondition(
			and(
				gt(ExemptionTable.c.a, "m"),
				new EqualityCondition(ExemptionTable.c.nullableB, "b"),
			),
		);

		expect(result?.index_).toBe(idxANullableB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual(["gt"]);
		expect(result?.filterConditions_.map((c) => c.type)).toEqual(["eq"]);
	});

	it("mustScan composite loses to a queryable non-composite", () => {
		// From eq(nullableB): idxANullableB's run is empty (leftmost `a` unconstrained)
		// -> mustScan candidate. eq(d) yields the queryable idxD, which must win
		const result = getBestQueryableIndexForAndCondition(
			and(
				new EqualityCondition(TestTable.c.nullableB, "b"),
				eq(TestTable.c.d, "z"),
				like(TestTable.c.b, /x/),
			),
		);

		expect(result?.index_).toBe(idxD);
		expect(result?.mustScan_).toBeUndefined();
	});

	it("positive inArray participates in the eq-run", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(inArray(TestTable.c.a, ["x", "y"]), eq(TestTable.c.b, "z")),
		);

		expect(result?.index_).toBe(uniqAB);
		expect(result?.queryableConditions_.map((c) => c.type)).toEqual([
			"inArray",
			"eq",
		]);
	});

	it("returns undefined when no condition can use any index", () => {
		const result = getBestQueryableIndexForAndCondition(
			and(like(TestTable.c.b, /x/), isNull(TestTable.c.nullableE)),
		);

		expect(result).toBeUndefined();
	});
});
