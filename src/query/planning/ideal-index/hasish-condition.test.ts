import { describe, expect, it } from "bun:test";
import { array, number } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	HasBetweenCondition,
	HasCondition,
	HasGreaterThanCondition,
	HasLessThanCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { getIdealIndexForHasishCondition } from "./hasish-condition";

const { asc, desc } = QueryOrderMethods;
const { has, hasBetween, hasGt, hasGte, hasLt, hasLte } = QueryConditionMethods;

const getQueryPlan = (
	...args: Parameters<typeof getIdealIndexForHasishCondition>
) => {
	const result = getIdealIndexForHasishCondition(...args);
	return result?.mode_ === "query" ? result : undefined;
};

const getScanPlan = (
	...args: Parameters<typeof getIdealIndexForHasishCondition>
) => {
	const result = getIdealIndexForHasishCondition(...args);
	return result?.mode_ === "scan" ? result : undefined;
};

const T = createTable(
	"has_t",
	{
		aliases: array<string>(),
		flagged: array<string>(),
		id: number(),
		looseEnds: array<string>().nullable(),
		mentionables: array<string>().nullable(),
		mentions: array<string>(),
		notes: array<string>(),
		tags: array<string>(),
	},
	(
		{ id, tags, mentions, aliases, flagged, mentionables, looseEnds },
		{ idx, multiEntry, pk },
	) => [
		pk().on(id),
		multiEntry("tagsIdx").on(tags),
		idx("mentionsIdxRegular").on(mentions),
		multiEntry("aliasesMulti").on(aliases),
		idx("aliasesRegular").on(aliases),
		multiEntry("flaggedUnique").on(flagged).unique(),
		multiEntry("flaggedMulti").on(flagged),
		multiEntry("mentionablesMulti").on(mentionables),
		multiEntry("looseEndsMulti").on(looseEnds),
		idx("mentionablesRegular").on(mentionables),
	],
);

const tagsIdx = T.skMap.get("tagsIdx");
const aliasesMulti = T.skMap.get("aliasesMulti");
const flaggedUnique = T.skMap.get("flaggedUnique");
const mentionsIdxRegular = T.skMap.get("mentionsIdxRegular");
const aliasesRegular = T.skMap.get("aliasesRegular");
const mentionablesRegular = T.skMap.get("mentionablesRegular");

describe(getIdealIndexForHasishCondition, () => {
	it("queries the multiEntry index with an only range for has", () => {
		const result = getQueryPlan(has(T.c.tags, "x"));

		expect(result?.index_).toBe(tagsIdx);
		expect(result?.mode_).toBe("query");
		expect(result?.range_).toEqual({ only: "x" });
		expect(result?.sort_).toBe("next");
		expect(result?.strategy_).toBe("lookup");
	});

	it("pins inclusivity via open for hasGt and hasGte", () => {
		expect(getQueryPlan(hasGt(T.c.tags, "m"))?.range_).toEqual({
			gt: { key: "m", open: true },
		});
		expect(getQueryPlan(hasGte(T.c.tags, "m"))?.range_).toEqual({
			gt: { key: "m", open: false },
		});
	});

	it("pins inclusivity via open for hasLt and hasLte", () => {
		expect(getQueryPlan(hasLt(T.c.tags, "m"))?.range_).toEqual({
			lt: { key: "m", open: true },
		});
		expect(getQueryPlan(hasLte(T.c.tags, "m"))?.range_).toEqual({
			lt: { key: "m", open: false },
		});
	});

	it("bounds both ends inclusively for hasBetween", () => {
		expect(getQueryPlan(hasBetween(T.c.tags, "a", "z"))?.range_).toEqual({
			gt: { key: "a", open: false },
			lt: { key: "z", open: false },
		});
	});

	it("queries the multiEntry index for negated has-family conditions, using the positive form's range, since the plan generator subtracts those rows", () => {
		const tags = T.c.tags;

		const hasResult = getQueryPlan(new HasCondition(tags, "x", true));
		expect(hasResult?.index_).toBe(tagsIdx);
		expect(hasResult?.mode_).toBe("query");
		expect(hasResult?.range_).toEqual({ only: "x" });
		expect(hasResult?.strategy_).toBe("diff");

		expect(
			getQueryPlan(new HasGreaterThanCondition(tags, "m", false, true))?.range_,
		).toEqual({ gt: { key: "m", open: true } });
		expect(
			getQueryPlan(new HasLessThanCondition(tags, "m", false, true))?.range_,
		).toEqual({ lt: { key: "m", open: true } });
		expect(
			getQueryPlan(
				new HasBetweenCondition(
					new HasGreaterThanCondition(tags, "m", true),
					new HasLessThanCondition(tags, "z", true),
					true,
				),
			)?.range_,
		).toEqual({ gt: { key: "m", open: false }, lt: { key: "z", open: false } });
	});

	it("gets no ideal index for negated has-family conditions on a nullable column, since `null` and `[]` rows are absent from the multiEntry index and cannot be differentiated", () => {
		expect(
			getIdealIndexForHasishCondition(
				new HasCondition(T.c.looseEnds, "x", true),
			),
		).toBeUndefined();
	});

	it("falls back to a regular-index scan when no multiEntry index exists for the column", () => {
		const result = getScanPlan(has(T.c.mentions, "x"));

		expect(result).toBeDefined();
		expect(result?.index_).toBe(mentionsIdxRegular);
		expect(result?.mode_).toBe("scan");
	});

	it("prefers a multiEntry query over a regular-index scan when both exist", () => {
		const result = getIdealIndexForHasishCondition(has(T.c.aliases, "x"));

		expect(result?.mode_).toBe("query");
		expect(result?.index_).toBe(aliasesMulti);
	});

	it("delegates sorting to a regular-index scan since its iteration order matches whole-array ordering", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.mentions)];
		const result = getScanPlan(has(T.c.mentions, "x"), orderBy);

		expect(result).toBeDefined();
		expect(result?.sort_).toBe("next");
	});

	it("falls back to a regular-index scan for negated has on a nullable column, since `null` rows fail the condition's eval anyway and `[]` rows are present in a regular index", () => {
		const result = getScanPlan(new HasCondition(T.c.mentionables, "x", true));

		expect(result).toBeDefined();
		expect(result?.index_).toBe(mentionablesRegular);
		expect(result?.mode_).toBe("scan");
	});

	it("falls back to a regular-index scan for negated has on a non-nullable column without a multiEntry index", () => {
		const result = getScanPlan(new HasCondition(T.c.mentions, "x", true));

		expect(result).toBeDefined();
		expect(result?.index_).toBe(mentionsIdxRegular);
		expect(result?.mode_).toBe("scan");
	});

	it("prefers a regular-index scan over the multiEntry diff plan for negated has when both index kinds exist", () => {
		const result = getIdealIndexForHasishCondition(
			new HasCondition(T.c.aliases, "x", true),
		);

		expect(result?.mode_).toBe("scan");
		expect(result?.index_).toBe(aliasesRegular);
	});

	it("prefers the multiEntry index when an array column has both index kinds", () => {
		expect(getQueryPlan(has(T.c.aliases, "x"))?.index_).toBe(aliasesMulti);
	});

	it("prefers a unique multiEntry index over a regular one", () => {
		expect(getQueryPlan(has(T.c.flagged, "x"))?.index_).toBe(flaggedUnique);
	});

	it("keeps requested sorting in-memory for multiEntry indexes, since their iteration order is (subkey, primary key), not the rows' array values", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.tags)];
		const result = getQueryPlan(has(T.c.tags, "x"), orderBy);

		expect(result?.sort_).toEqual(orderBy);
	});

	it("keeps requested desc sorting in-memory for multiEntry indexes too", () => {
		const orderBy: AtLeastOneOrderByCondition = [desc(T.c.tags)];
		const result = getQueryPlan(has(T.c.tags, "x"), orderBy);

		expect(result?.sort_).toEqual(orderBy);
	});

	it("keeps requested sorting in-memory when the orderBy targets a column outside the multiEntry index", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.mentions)];
		const result = getQueryPlan(has(T.c.tags, "x"), orderBy);

		expect(result?.sort_).toEqual(orderBy);
	});

	it("gets no ideal index for an array column with no index", () => {
		expect(
			getIdealIndexForHasishCondition(has(T.c.notes, "x")),
		).toBeUndefined();
	});
});
