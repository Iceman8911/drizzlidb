import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	CustomCondition,
	GreaterThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	OrCondition,
	QueryConditionMethods,
	RangeCondition,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "../constants";
import { getIdealIndexForAndCondition } from "./and-condition";

const { asc } = QueryOrderMethods;
const { and, custom, eq, gt, gte, has, inArray, isNull, lt } =
	QueryConditionMethods;

/** Scan candidates carry no `matched_` / `filter_` / `ranges_`, so query assertions go through this guard */
const getQueryPlan = (
	condition: Parameters<typeof getIdealIndexForAndCondition>[0],
	sortingConditions?: Parameters<typeof getIdealIndexForAndCondition>[1],
) => {
	const result = getIdealIndexForAndCondition(condition, sortingConditions);
	return result?.mode_ === "query" ? result : undefined;
};

// multi-range unions are order-agnostic, so compare them as sets
const keySet = (ranges: ReadonlyArray<unknown>) =>
	new Set(ranges.map((range) => JSON.stringify(range)));

const T1 = createTable(
	"and_t1",
	{
		bio: string(),
		city: string(),
		email: string(),
		id: number(),
		name: string(),
		nickname: string().nullable(),
		region: string(),
	},
	({ id, name, city, email, region, nickname, bio }, { idx, pk, uniq }) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxNameCity").on(name, city),
		uniq("uniqNameEmail").on(name, email),
		idx("idxNameRegionNickname").on(name, region, nickname),
		idx("idxBio").on(bio),
		idx("idxCityBio").on(city, bio),
	],
);

const idxName = T1.skMap.get("idxName");
const idxNameCity = T1.skMap.get("idxNameCity");
const idxCityBio = T1.skMap.get("idxCityBio");
const uniqNameEmail = T1.skMap.get("uniqNameEmail");

// chain-builder behavior is directly observable here: the nickname composite is voided by
// its unbound nullable member unless a sibling excludes null, the block composite survives
const T1b = createTable(
	"and_t1b",
	{
		block: string(),
		city: string(),
		id: number(),
		name: string(),
		nickname: string().nullable(),
		region: string(),
	},
	({ id, name, region, city, block, nickname }, { idx, pk }) => [
		pk().on(id),
		idx("idxNameRegionNickname").on(name, region, nickname),
		idx("idxNameRegionBlock").on(name, region, block),
		idx("idxT1bNameCity").on(name, city),
	],
);

const idxT1bNameCity = T1b.skMap.get("idxT1bNameCity");
const idxNameRegionBlock = T1b.skMap.get("idxNameRegionBlock");
const idxT1bNameRegionNickname = T1b.skMap.get("idxNameRegionNickname");

const T3 = createTable(
	"and_t3",
	{ id: number(), inviteCode: string().nullable(), referral: string() },
	({ id, inviteCode, referral }, { idx, pk }) => [
		pk().on(id),
		idx("idxInviteReferral").on(inviteCode, referral),
	],
);

const idxInviteReferral = T3.skMap.get("idxInviteReferral");

const T4 = createTable(
	"and_t4",
	{ ghost: string().nullable(), id: number(), name: string() },
	({ id, ghost, name }, { idx, pk }) => [
		pk().on(id),
		idx("idxGhostName").on(ghost, name),
	],
);

const T5 = createTable(
	"and_t5",
	{
		id: number(),
		mid: string(),
		tier8: string().enum("a", "b", "c", "d", "e", "f", "g", "h"),
	},
	({ id, tier8, mid }, { idx, pk }) => [
		pk().on(id),
		idx("idxTier8Mid").on(tier8, mid),
	],
);

const T6 = createTable(
	"and_t6",
	{ id: number(), name: string(), tags: array<string>() },
	({ id, tags, name }, { idx, multiEntry, pk }) => [
		pk().on(id),
		multiEntry("tagsIdx").on(tags),
		idx("idxT6Name").on(name),
	],
);

const tagsIdx = T6.skMap.get("tagsIdx");
const idxT6Name = T6.skMap.get("idxT6Name");

const T7 = createTable(
	"and_t7",
	{
		alpha: string(),
		beta: string(),
		delta: string(),
		gamma: string(),
		id: number(),
	},
	({ id, alpha, beta, gamma, delta }, { idx, pk }) => [
		pk().on(id),
		idx("idxAlphaBeta").on(alpha, beta),
		idx("idxGammaDelta").on(gamma, delta),
	],
);

const idxAlphaBeta = T7.skMap.get("idxAlphaBeta");
const idxGammaDelta = T7.skMap.get("idxGammaDelta");

const T8 = createTable(
	"and_t8",
	{ alpha: string(), beta: string(), id: number(), name: string() },
	({ id, name, alpha, beta }, { idx, pk }) => [
		pk().on(id),
		idx("idxT8Name").on(name),
		idx("idxT8AlphaBeta").on(alpha, beta),
	],
);

const idxT8Name = T8.skMap.get("idxT8Name");

const T9 = createTable(
	"and_t9",
	{
		email: string(),
		id: number(),
		nickname: string().nullable(),
		phone: string(),
	},
	({ id, phone, nickname, email }, { idx, pk }) => [
		pk().on(id),
		idx("idxPhoneNickname").on(phone, nickname),
		idx("idxNicknameEmail").on(nickname, email),
	],
);

const idxPhoneNickname = T9.skMap.get("idxPhoneNickname");

const T10 = createTable(
	"and_t10",
	{ bio: string(), email: string(), id: number() },
	({ id, email, bio }, { idx, pk }) => [
		pk().on(id),
		idx("idxEmailBio").on(email, bio),
		idx("idxBioEmail").on(bio, email),
	],
);

const idxEmailBio = T10.skMap.get("idxEmailBio");

describe(getIdealIndexForAndCondition, () => {
	it("fully absorbs an eq pair into a single composite-only range", () => {
		const result = getQueryPlan(and(eq(T1.c.name, "n"), eq(T1.c.city, "c")));

		expect(result?.index_).toBe(idxNameCity);
		expect(result?.mode_).toBe("query");
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
		expect(result?.ranges_).toEqual([{ only: ["n", "c"] }]);
	});

	it("keeps the scalar only unwrap for a single-member AND", () => {
		const result = getQueryPlan(and(eq(T1.c.name, "n")));

		expect(result?.index_).toBe(idxName);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(0);
		expect(result?.ranges_).toEqual([{ only: "n" }]);
	});

	it("enumerates the cartesian only ranges for an eq by inArray chain", () => {
		const result = getQueryPlan(
			and(eq(T1.c.name, "n"), inArray(T1.c.city, ["c1", "c2"])),
		);

		expect(result?.index_).toBe(idxNameCity);
		expect(result?.matched_).toHaveLength(2);
		expect(keySet(result?.ranges_ ?? [])).toEqual(
			keySet([{ only: ["n", "c1"] }, { only: ["n", "c2"] }]),
		);
	});

	it("yields one range for a single-element inArray", () => {
		const result = getQueryPlan(
			and(eq(T1.c.name, "n"), inArray(T1.c.city, ["c1"])),
		);

		expect(result?.ranges_).toEqual([{ only: ["n", "c1"] }]);
	});

	it("pads with MAX and clamps the block for an exclusive gt terminator", () => {
		const result = getQueryPlan(
			and(eq(T1b.c.name, "n"), gt(T1b.c.region, "m")),
		);

		expect(result?.index_).toBe(idxNameRegionBlock);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["n", "m", MAX_QUERY_RANGE_KEY], open: true },
				lt: { key: ["n", MAX_QUERY_RANGE_KEY], open: false },
			},
		]);
	});

	it("omits the MAX suffix for an inclusive gte terminator", () => {
		const result = getQueryPlan(
			and(eq(T1b.c.name, "n"), gte(T1b.c.region, "m")),
		);

		expect(result?.index_).toBe(idxNameRegionBlock);
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["n", "m"], open: false },
				lt: { key: ["n", MAX_QUERY_RANGE_KEY], open: false },
			},
		]);
	});

	it("gives equalityish conditions the column slot over rangeish siblings", () => {
		const result = getQueryPlan(and(eq(T1.c.name, "n"), gt(T1.c.name, "a")));

		expect(result?.index_).toBe(idxName);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.filter_?.[0]?.type).toBe("gt");
	});

	it("absorbs only the last rangeish condition per column", () => {
		const result = getQueryPlan(and(gt(T1.c.name, "a"), lt(T1.c.name, "z")));

		expect(result?.index_).toBe(idxName);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.ranges_).toEqual([{ lt: { key: "z", open: true } }]);
	});

	it("prefers a query candidate over a scan candidate", () => {
		// like(bio) yields a scan candidate that loses to eq(name)'s query candidate
		const result = getQueryPlan(
			and(new LikeCondition(T1.c.bio, /x/), eq(T1.c.name, "n")),
		);

		expect(result?.index_).toBe(idxName);
		expect(result?.mode_).toBe("query");
	});

	it("prefers a unique fully-fulfilled composite at equal absorption", () => {
		const result = getQueryPlan(
			and(eq(T1.c.name, "n"), eq(T1.c.email, "e"), eq(T1.c.city, "c")),
		);

		expect(result?.index_).toBe(uniqNameEmail);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(1);
	});

	it("treats a positive inArray filler as most-cardinal", () => {
		const result = getQueryPlan(
			and(inArray(T1.c.name, ["n1", "n2"]), eq(T1.c.email, "e")),
		);

		expect(result?.index_).toBe(uniqNameEmail);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
	});

	it("ranks cardinality before sorting", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T1.c.name),
			asc(T1.c.city),
		];
		const result = getQueryPlan(
			and(eq(T1.c.name, "n"), eq(T1.c.email, "e"), eq(T1.c.city, "c")),
			orderBy,
		);

		expect(result?.index_).toBe(uniqNameEmail);
		expect(result?.sort_).toEqual(orderBy);
	});

	it("ranks sorting before absorption", () => {
		// the delegable candidate must be iterated last: the comparator only applies the
		// sorting check when the challenger satisfies sorting
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T1b.c.name),
			asc(T1b.c.city),
		];
		const result = getQueryPlan(
			and(gt(T1b.c.region, "m"), eq(T1b.c.name, "n")),
			orderBy,
		);

		expect(result?.index_).toBe(idxT1bNameCity);
		expect(result?.sort_).toBe("next");
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});

	it("keeps requested sorting in-memory when the winning plan unions multiple ranges", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T1.c.city), asc(T1.c.bio)];
		const result = getQueryPlan(
			and(inArray(T1.c.city, ["c1", "c2"]), eq(T1.c.bio, "b")),
			orderBy,
		);

		expect(result?.index_).toBe(idxCityBio);
		expect(result?.sort_).toEqual(orderBy);
	});

	it("prefers the candidate with delegable sorting between two scans", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T7.c.alpha)];
		const result = getIdealIndexForAndCondition(
			and(eq(T7.c.delta, "d"), eq(T7.c.beta, "b")),
			orderBy,
		);

		expect(result?.index_).toBe(idxAlphaBeta);
		expect(result?.mode_).toBe("scan");
	});

	it("lets the first candidate stand between two scans with no delegable sorting", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T7.c.beta)];
		const result = getIdealIndexForAndCondition(
			and(eq(T7.c.delta, "d"), eq(T7.c.beta, "b")),
			orderBy,
		);

		expect(result?.index_).toBe(idxGammaDelta);
		expect(result?.mode_).toBe("scan");
	});

	it("prefers a query candidate with in-memory sorting over a scan with free sorting", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T8.c.alpha)];
		const result = getQueryPlan(
			and(eq(T8.c.name, "n"), eq(T8.c.beta, "b")),
			orderBy,
		);

		expect(result?.index_).toBe(idxT8Name);
		expect(result?.mode_).toBe("query");
	});

	it("gets no scan candidate for custom() on a nullable column, since it may match `null`", () => {
		// custom on a nullable column can match `null`, so the scan-only pipeline rejects it outright
		const result = getQueryPlan(
			and(new CustomCondition(T1.c.nickname, () => true), eq(T1.c.name, "n")),
		);

		expect(result?.index_).toBe(idxName);
		expect(result?.mode_).toBe("query");
		expect(result?.filter_?.[0]?.type).toBe("custom");
	});

	it("custom() on a non-nullable column only yields a scan candidate, since it can never match `null`", () => {
		// the custom scan candidate on idxBio loses to eq(city)'s query candidate
		const result = getQueryPlan(
			and(
				custom(T1.c.bio, () => true),
				eq(T1.c.city, "c"),
			),
		);

		expect(result?.index_).toBe(idxCityBio);
		expect(result?.mode_).toBe("query");
		expect(result?.filter_?.[0]?.type).toBe("custom");

		// a lone custom focus has no queryable sibling to outrank it
		expect(
			getIdealIndexForAndCondition(and(custom(T1.c.name, () => true))),
		).toStrictEqual({ index_: idxName, mode_: "scan", sort_: "next" });
	});

	it("lets a negated isNull sibling exempt the unbound nullable member", () => {
		const result = getQueryPlan(
			and(eq(T9.c.phone, "p"), new IsNullCondition(T9.c.nickname, true)),
		);

		expect(result?.index_).toBe(idxPhoneNickname);
		expect(result?.mode_).toBe("query");
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["p", MIN_QUERY_RANGE_KEY], open: false },
				lt: { key: ["p", MAX_QUERY_RANGE_KEY], open: false },
			},
		]);
	});

	it("lets a negated like sibling exempt the unbound nullable member", () => {
		const result = getQueryPlan(
			and(eq(T9.c.phone, "p"), new LikeCondition(T9.c.nickname, /y/, true)),
		);

		expect(result?.index_).toBe(idxPhoneNickname);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});

	it("lets a positive isNull sibling disqualify every index on the nullable member", () => {
		// the sought rows are absent from any index containing nickname; the isNull scan
		// candidate on idxNicknameEmail is rejected by the AND-lane null guard since the
		// AND can match null there, and a difference-of-rows plan is pending downstream
		const result = getIdealIndexForAndCondition(
			and(eq(T9.c.phone, "p"), isNull(T9.c.nickname)),
		);

		expect(result).toBeUndefined();
	});

	it("degrades the composite to a scan candidate when the chain absorbs nothing", () => {
		// negated inArray cannot join the chain, so nothing is absorbed
		const result = getIdealIndexForAndCondition(
			and(
				eq(T3.c.referral, "r"),
				new InArrayCondition(T3.c.inviteCode, ["a"], true),
			),
		);

		expect(result?.index_).toBe(idxInviteReferral);
		expect(result?.mode_).toBe("scan");
		expect(result).not.toHaveProperty("matched_");
	});

	it("puts an eq sibling after a domainless gap in filter_ with width-matching padding", () => {
		const result = getQueryPlan(
			and(eq(T1b.c.name, "n"), eq(T1b.c.nickname, "k")),
		);

		expect(result?.index_).toBe(idxT1bNameRegionNickname);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.ranges_).toEqual([
			{
				gt: {
					key: ["n", MIN_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY],
					open: false,
				},
				lt: {
					key: ["n", MAX_QUERY_RANGE_KEY, MAX_QUERY_RANGE_KEY],
					open: false,
				},
			},
		]);
	});

	it("lets a post-termination eq sibling filter while the range keeps its suffix and clamp", () => {
		const result = getQueryPlan(
			and(eq(T1b.c.name, "n"), gt(T1b.c.region, "m"), eq(T1b.c.nickname, "k")),
		);

		expect(result?.index_).toBe(idxT1bNameRegionNickname);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["n", "m", MAX_QUERY_RANGE_KEY], open: true },
				lt: { key: ["n", MAX_QUERY_RANGE_KEY], open: false },
			},
		]);
	});

	it("lets a post-termination rangeish sibling filter the same way", () => {
		const result = getQueryPlan(
			and(eq(T1b.c.name, "n"), gt(T1b.c.region, "m"), gt(T1b.c.nickname, "p")),
		);

		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.filter_?.[0]?.type).toBe("gt");
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["n", "m", MAX_QUERY_RANGE_KEY], open: true },
				lt: { key: ["n", MAX_QUERY_RANGE_KEY], open: false },
			},
		]);
	});

	it("voids the whole composite when a member is unbound and nullable", () => {
		// contrast: a non-nullable unbound lead falls through to domain continuation
		const result = getIdealIndexForAndCondition(and(eq(T4.c.name, "n")));

		expect(result).toBeUndefined();
	});

	it("voids the whole composite on a budget overflow instead of degrading to a scan", () => {
		// 8-member enum domain x 7 inArray values = 56 > MAX_ENUMERATED_COMPOSITE_KEYS;
		// the equalityish lane degrades to a scan here, the AND lane contributes nothing
		const values = ["m0", "m1", "m2", "m3", "m4", "m5", "m6"] as const;
		const result = getIdealIndexForAndCondition(and(inArray(T5.c.mid, values)));

		expect(result).toBeUndefined();
	});

	it("serves a hasish focus from the multiEntry index with siblings filtering", () => {
		const result = getQueryPlan(and(has(T6.c.tags, "x"), eq(T6.c.name, "n")));

		expect(result?.index_).toBe(tagsIdx);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
		expect(result?.ranges_).toEqual([{ only: "x" }]);
	});

	it("absorbs only one has condition per column", () => {
		const result = getQueryPlan(and(has(T6.c.tags, "x"), has(T6.c.tags, "y")));

		expect(result?.index_).toBe(tagsIdx);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});

	it("passes an or() sibling through to filter_", () => {
		const result = getQueryPlan(
			and(
				new OrCondition([has(T6.c.tags, "a"), has(T6.c.tags, "b")]),
				eq(T6.c.name, "n"),
			),
		);

		expect(result?.index_).toBe(idxT6Name);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_?.[0]?.type).toBe("or");
	});

	it("dedupes identical sub-conditions through the condition map", () => {
		const result = getQueryPlan(and(eq(T1.c.name, "n"), eq(T1.c.name, "n")));

		expect(result?.index_).toBe(idxName);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(0);
	});

	it("resolves full-tie query candidates by registration order", () => {
		const result = getQueryPlan(and(eq(T10.c.email, "e"), eq(T10.c.bio, "b")));

		expect(result?.index_).toBe(idxEmailBio);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
	});

	it("applies suffix and clamp for a RangeCondition terminator with trailing columns in a chain", () => {
		const result = getQueryPlan(
			and(
				eq(T1b.c.name, "n"),
				new RangeCondition(
					new GreaterThanCondition(T1b.c.region, "a", false),
					new LessThanCondition(T1b.c.region, "z", false),
				),
			),
		);

		expect(result?.index_).toBe(idxNameRegionBlock);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
		expect(result?.ranges_).toEqual([
			{
				gt: { key: ["n", "a", MAX_QUERY_RANGE_KEY], open: true },
				lt: { key: ["n", "z", MIN_QUERY_RANGE_KEY], open: true },
			},
		]);
	});
});
