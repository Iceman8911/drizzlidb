import { describe, expect, it } from "bun:test";
import { array, number } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import { HasCondition, QueryConditionMethods } from "@/query/conditions/where";
import { createTable } from "@/table";
import { getIdealIndexForHasishCondition } from "../ideal-index/hasish-condition";
import { createQueryPlanFromHasishCondition } from "./hasish-condition";
import { convertIndexToIndexTarget } from "./shared";

const { asc } = QueryOrderMethods;
const { has, hasBetween, hasGt, hasLt } = QueryConditionMethods;

const T = createTable(
	"pgHas_t",
	{
		id: number(),
		looseEnds: array<string>().nullable(),
		mentions: array<string>(),
		tags: array<string>(),
	},
	({ id, tags, mentions, looseEnds }, { idx, multiEntry, pk }) => [
		pk().on(id),
		multiEntry("tagsIdx").on(tags),
		idx("mentionsIdxRegular").on(mentions),
		multiEntry("looseEndsMulti").on(looseEnds),
	],
);

const tagsIdx = T.skMap.get("tagsIdx");
const mentionsIdxRegular = T.skMap.get("mentionsIdxRegular");

const createPlan = createQueryPlanFromHasishCondition;

describe(createQueryPlanFromHasishCondition, () => {
	it("forwards the ideal has() range into a range-query plan on the multiEntry target", () => {
		const query = has(T.c.tags, "x");
		const ideal = getIdealIndexForHasishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.range_);
		expect(plan.sort_).toBe(ideal.sort_);
		expect(plan.target_).toEqual(convertIndexToIndexTarget(tagsIdx));
	});

	it("forwards the ideal ranges for hasGt/hasLt/hasBetween", () => {
		for (const query of [
			hasGt(T.c.tags, "m"),
			hasLt(T.c.tags, "m"),
			hasBetween(T.c.tags, "a", "z"),
		]) {
			const ideal = getIdealIndexForHasishCondition(query);
			const plan = createPlan({ highRowCost_: false, query_: query });

			expect(plan.type_).toBe("range-query");
			if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
				throw new Error(
					"expected plan.type_ to be range-query and ideal?.mode_ to be query",
				);

			expect(plan.range_).toEqual(ideal.range_);
		}
	});

	it("plans negated has() as a union of two row differences", () => {
		const query = new HasCondition(T.c.tags, "x", true);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.dedupe_).toBe(true);
		expect(plan.keysFirst_).toBe(true);
		expect(plan.plans_.map(({ type_ }) => type_)).toStrictEqual([
			"diff-of-rows",
			"diff-of-rows",
		]);

		const [absentEntries, nonMatchingEntries] = plan.plans_;
		if (
			absentEntries?.type_ !== "diff-of-rows" ||
			nonMatchingEntries?.type_ !== "diff-of-rows"
		)
			throw new Error(
				"expected absentEntries?.type_ to be diff-of-rows and nonMatchingEntries?.type_ to be diff-of-rows",
			);

		expect(absentEntries.minuend_.type_).toBe("index-scan");
		if (absentEntries.minuend_.type_ !== "index-scan")
			throw new Error("expected absentEntries.minuend_.type_ to be index-scan");
		expect(absentEntries.minuend_.target_.kind_).toBe("primary");

		expect(absentEntries.subtrahend_.type_).toBe("index-scan");
		if (absentEntries.subtrahend_.type_ !== "index-scan")
			throw new Error(
				"expected absentEntries.subtrahend_.type_ to be index-scan",
			);
		expect(absentEntries.subtrahend_.target_.kind_).toBe("secondary");
		if (absentEntries.subtrahend_.target_.kind_ !== "secondary")
			throw new Error(
				"expected absentEntries.subtrahend_.target_.kind_ to be secondary",
			);

		expect(absentEntries.subtrahend_.target_.name_).toBe(tagsIdx.name);
		expect(nonMatchingEntries.minuend_.type_).toBe("index-scan");
		expect(nonMatchingEntries.subtrahend_.type_).toBe("range-query");
	});

	it("full scans negated has() on a nullable array column", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: new HasCondition(T.c.looseEnds, "x", true),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("falls back to an index scan when the array column only has a regular index", () => {
		const query = has(T.c.mentions, "x");
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(mentionsIdxRegular),
			type_: "index-scan",
		});
	});

	it("scans the multiEntry index with residual filtering for positive has() when forceScan_ is set", () => {
		const query = has(T.c.tags, "x");
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: query,
		});

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(tagsIdx),
			type_: "index-scan",
		});
	});

	it("keeps negated has() as a union of diffs even when forceScan_ is set", () => {
		const query = new HasCondition(T.c.tags, "x", true);
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: query,
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.plans_.map(({ type_ }) => type_)).toStrictEqual([
			"diff-of-rows",
			"diff-of-rows",
		]);
	});

	it("keeps sorting in-memory for multiEntry indexes even when the orderBy column matches", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.tags)];
		const plan = createPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: has(T.c.tags, "x"),
		});

		expect(plan.type_).toBe("range-query");
		expect(plan.sort_).toEqual(orderBy);
	});
});
