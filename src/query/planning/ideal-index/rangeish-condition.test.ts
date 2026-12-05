import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	GreaterThanCondition,
	LessThanCondition,
	QueryConditionMethods,
	RangeCondition,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "../constants";
import { getIdealIndexForRangeishCondition } from "./rangeish-condition";

const { desc } = QueryOrderMethods;
const { gt, gte, lt, lte } = QueryConditionMethods;

/** Scan candidates carry no `ranges_`, so query assertions go through this guard */
const getQueryPlan = (
	condition: Parameters<typeof getIdealIndexForRangeishCondition>[0],
	sortingConditions?: Parameters<typeof getIdealIndexForRangeishCondition>[1],
) => {
	const result = getIdealIndexForRangeishCondition(
		condition,
		sortingConditions,
	);
	return result?.mode_ === "query" ? result : undefined;
};

// multi-range unions are order-agnostic, so compare them as sets
const keySet = (ranges: ReadonlyArray<unknown>) =>
	new Set(ranges.map((range) => JSON.stringify(range)));

const T = createTable(
	"rng_t",
	{
		block: string(),
		city: string(),
		comment: string(),
		district: string(),
		id: number(),
		mood: string().enum("m1", "m2"),
		name: string(),
		owner: string().nullable(),
		post: string(),
		region: string(),
		sidewalk: string(),
		status: string().enum("draft", "live"),
		tier: string().enum("t1", "t2", "t3"),
		ward: string(),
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
			ward,
			sidewalk,
			block,
			zone,
			owner,
		},
		{ idx, pk },
	) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxRegionCity").on(region, city),
		idx("idxStatusCity").on(status, city),
		idx("idxTierDistrictBlock").on(tier, district, block),
		idx("idxMoodPostBlock").on(mood, post, block),
		idx("idxTierPostUnit2").on(tier, post, district),
		idx("idxWardUnit").on(ward, district),
		idx("idxWardSidewalk").on(ward, sidewalk),
		idx("idxZoneOwner").on(zone, owner),
	],
);

const idxRegionCity = T.skMap.get("idxRegionCity");
const idxStatusCity = T.skMap.get("idxStatusCity");
const idxTierDistrictBlock = T.skMap.get("idxTierDistrictBlock");
const idxMoodPostBlock = T.skMap.get("idxMoodPostBlock");
const idxWardSidewalk = T.skMap.get("idxWardSidewalk");

describe(getIdealIndexForRangeishCondition, () => {
	it("pins inclusivity via open for one-sided bounds on a single-column index", () => {
		expect(getQueryPlan(gt(T.c.name, "m"))?.ranges_).toEqual([
			{ gt: { key: "m", open: true } },
		]);
		expect(getQueryPlan(gte(T.c.name, "m"))?.ranges_).toEqual([
			{ gt: { key: "m", open: false } },
		]);
		expect(getQueryPlan(lt(T.c.name, "m"))?.ranges_).toEqual([
			{ lt: { key: "m", open: true } },
		]);
		expect(getQueryPlan(lte(T.c.name, "m"))?.ranges_).toEqual([
			{ lt: { key: "m", open: false } },
		]);
	});

	it("pins both ends' inclusivity for a two-sided range on a single-column index", () => {
		const result = getQueryPlan(
			new RangeCondition(
				new GreaterThanCondition(T.c.name, "a", true),
				new LessThanCondition(T.c.name, "z", true),
			),
		);

		expect(result?.ranges_).toEqual([
			{
				gt: { key: "a", open: false },
				lt: { key: "z", open: false },
			},
		]);
	});

	it("appends the MAX sentinel for an exclusive gt leftmost with a trailing column", () => {
		const result = getQueryPlan(gt(T.c.region, "m"));

		expect(result?.index_).toBe(idxRegionCity);
		expect(result?.ranges_).toEqual([
			{ gt: { key: ["m", MAX_QUERY_RANGE_KEY], open: true } },
		]);
	});

	it("appends no suffix for an inclusive gte leftmost with a trailing column", () => {
		const result = getQueryPlan(gte(T.c.region, "m"));

		expect(result?.ranges_).toEqual([{ gt: { key: ["m"], open: false } }]);
	});

	it("appends the MIN sentinel for an exclusive lt leftmost with a trailing column", () => {
		const result = getQueryPlan(lt(T.c.region, "m"));

		expect(result?.ranges_).toEqual([
			{ lt: { key: ["m", MIN_QUERY_RANGE_KEY], open: true } },
		]);
	});

	it("appends the MAX sentinel for an inclusive lte leftmost with a trailing column", () => {
		const result = getQueryPlan(lte(T.c.region, "m"));

		expect(result?.ranges_).toEqual([
			{ lt: { key: ["m", MAX_QUERY_RANGE_KEY], open: false } },
		]);
	});

	it("clamps each range to its prefix block for gt mid on an enum'd lead", () => {
		const result = getQueryPlan(gt(T.c.city, "m"));

		expect(result?.index_).toBe(idxStatusCity);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["draft", "m"], open: true },
					lt: { key: ["draft", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["live", "m"], open: true },
					lt: { key: ["live", MAX_QUERY_RANGE_KEY], open: false },
				},
			]),
		);
	});

	it("mirrors the clamp with the MIN sentinel for lt mid on an enum'd lead", () => {
		const result = getQueryPlan(lt(T.c.city, "m"));

		expect(result?.index_).toBe(idxStatusCity);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["draft", MIN_QUERY_RANGE_KEY], open: false },
					lt: { key: ["draft", "m"], open: true },
				},
				{
					gt: { key: ["live", MIN_QUERY_RANGE_KEY], open: false },
					lt: { key: ["live", "m"], open: true },
				},
			]),
		);
	});

	it("gets no clamp for a two-sided range mid on an enum'd lead, since both bounds already confine it", () => {
		const result = getQueryPlan(
			new RangeCondition(
				new GreaterThanCondition(T.c.city, "a", true),
				new LessThanCondition(T.c.city, "z", true),
			),
		);

		expect(result?.index_).toBe(idxStatusCity);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["draft", "a"], open: false },
					lt: { key: ["draft", "z"], open: false },
				},
				{
					gt: { key: ["live", "a"], open: false },
					lt: { key: ["live", "z"], open: false },
				},
			]),
		);
	});

	it("combines suffix and clamp for gt mid on an enum'd lead with a trailing column", () => {
		const result = getQueryPlan(gt(T.c.district, "m"));

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["t1", "m", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t1", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t2", "m", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t2", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t3", "m", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t3", MAX_QUERY_RANGE_KEY], open: false },
				},
			]),
		);
	});

	it("omits the suffix for gte mid on an enum'd lead with a trailing column", () => {
		const result = getQueryPlan(gte(T.c.district, "m"));

		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["t1", "m"], open: false },
					lt: { key: ["t1", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t2", "m"], open: false },
					lt: { key: ["t2", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t3", "m"], open: false },
					lt: { key: ["t3", MAX_QUERY_RANGE_KEY], open: false },
				},
			]),
		);
	});

	it("degrades to a scan for a mid focus behind a non-enum lead", () => {
		const result = getIdealIndexForRangeishCondition(lt(T.c.sidewalk, "m"));

		expect(result?.index_).toBe(idxWardSidewalk);
		expect(result?.mode_).toBe("scan");
	});

	it("still sweeps gt when another index member is nullable, since those rows are absent from the index", () => {
		expect(
			getIdealIndexForRangeishCondition(gt(T.c.zone, "m")),
		).toBeUndefined();
	});

	it("prefers the candidate with fewer ranges between two queryable composites", () => {
		const result = getQueryPlan(gt(T.c.post, "m"));

		expect(result?.index_).toBe(idxMoodPostBlock);
		expect(result?.ranges_).toHaveLength(2);
	});

	it("delegates a matching desc ordering to the index", () => {
		const orderBy: AtLeastOneOrderByCondition = [desc(T.c.name)];
		const result = getIdealIndexForRangeishCondition(
			gt(T.c.name, "m"),
			orderBy,
		);

		expect(result?.sort_).toBe("prev");
	});

	it("combines suffix and clamp for an exclusive RangeCondition mid on an enum'd lead with a trailing column", () => {
		const result = getQueryPlan(
			new RangeCondition(
				new GreaterThanCondition(T.c.district, "a", false),
				new LessThanCondition(T.c.district, "z", false),
			),
		);

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["t1", "a", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t1", "z", MIN_QUERY_RANGE_KEY], open: true },
				},
				{
					gt: { key: ["t2", "a", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t2", "z", MIN_QUERY_RANGE_KEY], open: true },
				},
				{
					gt: { key: ["t3", "a", MAX_QUERY_RANGE_KEY], open: true },
					lt: { key: ["t3", "z", MIN_QUERY_RANGE_KEY], open: true },
				},
			]),
		);
	});

	it("omits the gt suffix but keeps the lt clamp for an inclusive RangeCondition mid on an enum'd lead with a trailing column", () => {
		const result = getQueryPlan(
			new RangeCondition(
				new GreaterThanCondition(T.c.district, "a", true),
				new LessThanCondition(T.c.district, "z", true),
			),
		);

		expect(result?.index_).toBe(idxTierDistrictBlock);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([
				{
					gt: { key: ["t1", "a"], open: false },
					lt: { key: ["t1", "z", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t2", "a"], open: false },
					lt: { key: ["t2", "z", MAX_QUERY_RANGE_KEY], open: false },
				},
				{
					gt: { key: ["t3", "a"], open: false },
					lt: { key: ["t3", "z", MAX_QUERY_RANGE_KEY], open: false },
				},
			]),
		);
	});

	it("gets no ideal index when the column has no indexes", () => {
		expect(
			getIdealIndexForRangeishCondition(gt(T.c.comment, "m")),
		).toBeUndefined();
	});
});
