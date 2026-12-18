import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	InArrayCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "../constants";
import { getIdealIndexForEqualityishCondition } from "./equalityish-condition";
import {
	getDomainOfAdapterKeysFromColumnLike,
	MAX_ENUMERATED_COMPOSITE_KEYS,
} from "./shared";

const { asc, desc } = QueryOrderMethods;
const { eq, inArray } = QueryConditionMethods;

/** Scan candidates carry no `ranges_`, so query assertions go through this guard */
const getQueryPlan = (
	condition: Parameters<typeof getIdealIndexForEqualityishCondition>[0],
	sortingConditions?: Parameters<
		typeof getIdealIndexForEqualityishCondition
	>[1],
) => {
	const result = getIdealIndexForEqualityishCondition(
		condition,
		sortingConditions,
	);
	return result?.mode_ === "query" ? result : undefined;
};

// multi-range unions are order-agnostic, so compare them as sets
const keySet = (ranges: ReadonlyArray<unknown>) =>
	new Set(ranges.map((range) => JSON.stringify(range)));

const T = createTable(
	"eq_t",
	{
		alias: string().nullable(),
		annex: string(),
		block: string(),
		city: string(),
		comment: string(),
		dialect: string(),
		district: string(),
		id: number(),
		label: string(),
		locale: string(),
		mood: string().enum("m1", "m2"),
		name: string(),
		owner: string().nullable(),
		post: string(),
		region: string(),
		sector: string(),
		status: string().enum("draft", "live"),
		tag: string(),
		tier: string().enum("t1", "t2", "t3"),
		unit: string(),
		ward: string(),
		zip: string(),
		zone: string(),
	},
	(
		{
			id,
			name,
			region,
			city,
			tier,
			status,
			mood,
			district,
			post,
			unit,
			block,
			annex,
			ward,
			tag,
			zip,
			sector,
			zone,
			owner,
			alias,
			label,
			locale,
			dialect,
		},
		{ idx, pk },
	) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxRegionCity").on(region, city),
		idx("idxStatusCity").on(status, city),
		idx("idxTierDistrictBlock").on(tier, district, block),
		idx("idxTierUnitBlockAnnex").on(tier, unit, block, annex),
		idx("idxMoodPostBlock").on(mood, post, block),
		idx("idxTierPostUnit").on(tier, post, unit),
		idx("idxTag").on(tag),
		idx("idxZipSector").on(zip, sector),
		idx("idxZoneOwner").on(zone, owner),
		idx("idxAliasLabel").on(alias, label),
		idx("idxLocale").on(locale),
		idx("idxLocaleDialect").on(locale, dialect),
		idx("idxWardBlock").on(ward, block),
		idx("idxWardUnit").on(ward, unit),
	],
);

const idxName = T.skMap.get("idxName");
const idxRegionCity = T.skMap.get("idxRegionCity");
const idxStatusCity = T.skMap.get("idxStatusCity");
const idxTierDistrictBlock = T.skMap.get("idxTierDistrictBlock");
const idxTierUnitBlockAnnex = T.skMap.get("idxTierUnitBlockAnnex");
const idxMoodPostBlock = T.skMap.get("idxMoodPostBlock");
const idxTag = T.skMap.get("idxTag");
const idxZipSector = T.skMap.get("idxZipSector");
const idxAliasLabel = T.skMap.get("idxAliasLabel");
const idxLocaleDialect = T.skMap.get("idxLocaleDialect");
const idxWardBlock = T.skMap.get("idxWardBlock");

const budgetValues = (length: number) =>
	Array.from({ length }, (_, i) => `k${i}`) as [string, ...string[]];

describe(getIdealIndexForEqualityishCondition, () => {
	it("emits the bare key for eq on a single-column index", () => {
		const result = getQueryPlan(eq(T.c.name, "x"));

		expect(result?.index_).toBe(idxName);
		expect(result?.mode_).toBe("query");
		expect(result?.ranges_).toEqual(["x"]);
		expect(result?.sort_).toBe("next");
	});

	it("pads trailing columns with closed sentinels when eq is leftmost on a composite", () => {
		const result = getQueryPlan(eq(T.c.region, "r"));

		expect(result?.index_).toBe(idxRegionCity);
		expect(result?.mode_).toBe("query");
		expect(result?.ranges_).toEqual([
			{ gt: ["r", MIN_QUERY_RANGE_KEY], lt: ["r", MAX_QUERY_RANGE_KEY] },
		]);
	});

	it("enumerates one key per member for eq rightmost on an enum'd lead", () => {
		const result = getQueryPlan(eq(T.c.city, "c"));

		expect(result?.index_).toBe(idxStatusCity);
		expect(result?.mode_).toBe("query");
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				["draft", "c"],
				["live", "c"],
			]),
		);
	});

	it("pads one trailing column for eq mid on an enum'd lead", () => {
		const result = getQueryPlan(eq(T.c.district, "d"));

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: ["t1", "d", MIN_QUERY_RANGE_KEY],
					lt: ["t1", "d", MAX_QUERY_RANGE_KEY],
				},
				{
					gt: ["t2", "d", MIN_QUERY_RANGE_KEY],
					lt: ["t2", "d", MAX_QUERY_RANGE_KEY],
				},
				{
					gt: ["t3", "d", MIN_QUERY_RANGE_KEY],
					lt: ["t3", "d", MAX_QUERY_RANGE_KEY],
				},
			]),
		);
	});

	it("pads two trailing columns with width-2 sentinels for eq mid on an enum'd lead", () => {
		const result = getQueryPlan(eq(T.c.unit, "u"));

		expect(result?.index_).toBe(idxTierUnitBlockAnnex);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: ["t1", "u", MIN_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY],
					lt: ["t1", "u", MAX_QUERY_RANGE_KEY, MAX_QUERY_RANGE_KEY],
				},
				{
					gt: ["t2", "u", MIN_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY],
					lt: ["t2", "u", MAX_QUERY_RANGE_KEY, MAX_QUERY_RANGE_KEY],
				},
				{
					gt: ["t3", "u", MIN_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY],
					lt: ["t3", "u", MAX_QUERY_RANGE_KEY, MAX_QUERY_RANGE_KEY],
				},
			]),
		);
	});

	it("enumerates the lead-by-values product for inArray mid on an enum'd lead", () => {
		const result = getQueryPlan(inArray(T.c.district, ["d1", "d2"]));

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(result?.ranges_).toHaveLength(6);
	});

	it("emits one key for inArray with a single element", () => {
		const result = getQueryPlan(inArray(T.c.tag, ["k"]));

		expect(result?.index_).toBe(idxTag);
		expect(result?.ranges_).toEqual(["k"]);
	});

	it("emits one key per element for inArray on a single-column index", () => {
		const result = getQueryPlan(inArray(T.c.tag, ["a", "b"]));

		expect(result?.ranges_).toEqual(["a", "b"]);
	});

	it("degrades to a scan for eq mid behind a non-enum non-nullable lead", () => {
		const result = getIdealIndexForEqualityishCondition(eq(T.c.sector, "s"));

		expect(result?.index_).toBe(idxZipSector);
		expect(result?.mode_).toBe("scan");
	});

	it("still queries inArray at the MAX_ENUMERATED_COMPOSITE_KEYS budget", () => {
		const result = getQueryPlan(
			inArray(T.c.tag, budgetValues(MAX_ENUMERATED_COMPOSITE_KEYS)),
		);

		expect(result?.mode_).toBe("query");
		expect(result?.ranges_).toHaveLength(MAX_ENUMERATED_COMPOSITE_KEYS);
	});

	it("degrades to a scan when inArray goes over the budget", () => {
		const result = getIdealIndexForEqualityishCondition(
			inArray(T.c.tag, budgetValues(MAX_ENUMERATED_COMPOSITE_KEYS + 1)),
		);

		expect(result?.mode_).toBe("scan");
	});

	it("degrades to a scan when an enum-lead by inArray product goes over the budget", () => {
		const domainSize = idxTierDistrictBlock.columnLikes.reduce(
			(sum, columnLike) =>
				sum + getDomainOfAdapterKeysFromColumnLike(columnLike).length,
			0,
		);
		const minBudgetToExceed =
			Math.ceil(MAX_ENUMERATED_COMPOSITE_KEYS / domainSize) + 1;

		const result = getIdealIndexForEqualityishCondition(
			inArray(T.c.district, budgetValues(minBudgetToExceed)),
		);

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(result?.mode_).toBe("scan");
	});

	it("still sweeps eq when another index member is nullable, since those rows are absent from the index", () => {
		expect(
			getIdealIndexForEqualityishCondition(eq(T.c.zone, "z")),
		).toBeUndefined();
	});

	it("exempts a nullable focus column from the sweep, since those rows can never match anyway", () => {
		// rows absent from idxAliasLabel have a null alias, which eq(alias) never matches
		const result = getQueryPlan(eq(T.c.alias, "a"));

		expect(result?.index_).toBe(idxAliasLabel);
		expect(result?.mode_).toBe("query");
	});

	it("delegates to index order for matching asc and desc orderings", () => {
		const ascResult = getIdealIndexForEqualityishCondition(eq(T.c.name, "x"), [
			asc(T.c.name),
		]);
		expect(ascResult?.sort_).toBe("next");

		const descResult = getIdealIndexForEqualityishCondition(eq(T.c.name, "x"), [
			desc(T.c.name),
		]);
		expect(descResult?.sort_).toBe("prev");
	});

	it("falls back to the orderBy array when it exceeds the index width", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T.c.name),
			asc(T.c.comment),
		];
		const result = getIdealIndexForEqualityishCondition(
			eq(T.c.name, "x"),
			orderBy,
		);

		expect(result?.sort_).toEqual(orderBy);
	});

	it("keeps requested sorting in-memory for a multi-range union, since its concatenated segments aren't globally index-ordered", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T.c.region),
			asc(T.c.city),
		];
		const result = getQueryPlan(inArray(T.c.region, ["r1", "r2"]), orderBy);

		expect(result?.index_).toBe(idxRegionCity);
		expect(result?.sort_).toEqual(orderBy);
	});

	it("prefers a sorting-satisfying candidate at equal shape", () => {
		const result = getQueryPlan(eq(T.c.ward, "w"), [
			asc(T.c.ward),
			asc(T.c.block),
		]);

		expect(result?.index_).toBe(idxWardBlock);
		expect(result?.sort_).toBe("next");
	});

	it("prefers the candidate with fewer ranges between two queryable composites", () => {
		const result = getQueryPlan(eq(T.c.post, "p"));

		expect(result?.index_).toBe(idxMoodPostBlock);
		expect(result?.ranges_).toHaveLength(2);
	});

	it("prefers a sorting-satisfying composite over a non-composite when sorting is requested", () => {
		const result = getIdealIndexForEqualityishCondition(eq(T.c.locale, "l"), [
			asc(T.c.locale),
			asc(T.c.dialect),
		]);

		expect(result?.index_).toBe(idxLocaleDialect);
	});

	it("gets no ideal index when the column has no indexes", () => {
		expect(
			getIdealIndexForEqualityishCondition(eq(T.c.comment, "x")),
		).toBeUndefined();
	});

	it("falls back to a scan for negated inArray instead of a k-lookup union, since the diff plan costs more than scanning keys and probing a hash set", () => {
		const result = getIdealIndexForEqualityishCondition(
			new InArrayCondition(T.c.tag, ["a", "b", "c"], true),
		);

		expect(result?.index_).toBe(idxTag);
		expect(result?.mode_).toBe("scan");
	});

	it("still scans for negated inArray with a single element, which normalization does not rewrite", () => {
		const result = getIdealIndexForEqualityishCondition(
			new InArrayCondition(T.c.tag, ["a"], true),
		);

		expect(result?.mode_).toBe("scan");
	});

	it("delegates sorting to index order for negated inArray scans", () => {
		const result = getIdealIndexForEqualityishCondition(
			new InArrayCondition(T.c.tag, ["a", "b"], true),
			[asc(T.c.tag)],
		);

		expect(result?.mode_).toBe("scan");
		expect(result?.sort_).toBe("next");
	});

	it("scans the best composite for negated inArray", () => {
		const result = getIdealIndexForEqualityishCondition(
			new InArrayCondition(T.c.zip, ["z1", "z2"], true),
		);

		expect(result?.index_).toBe(idxZipSector);
		expect(result?.mode_).toBe("scan");
	});

	it("gets no ideal index for negated inArray when the only composite has a nullable non-focus member, since `null` rows must be returned and would be absent from it", () => {
		expect(
			getIdealIndexForEqualityishCondition(
				new InArrayCondition(T.c.zone, ["z1"], true),
			),
		).toBeUndefined();
	});
});
