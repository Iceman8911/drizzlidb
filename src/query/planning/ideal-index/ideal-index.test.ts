import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import { createTable } from "@/table";
import { QueryOrderMethods } from "../../conditions/order-by";
import {
	CustomCondition,
	EqualityCondition,
	GreaterThanCondition,
	HasBetweenCondition,
	HasCondition,
	HasGreaterThanCondition,
	HasLessThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	QueryConditionMethods,
	RangeCondition,
} from "../../conditions/where";
import {
	getBestIndexForAndCondition,
	getBestIndexForValueComparisonCondition,
} from "./and-condition";

const PlanningTable = createTable(
	"planning",
	{
		aliases: array<string>(),
		bio: string(),
		city: string(),
		comment: string(),
		email: string(),
		handle: string(),
		id: number(),
		inviteCode: string().nullable(),
		mentions: array<string>(),
		name: string(),
		nickname: string().nullable(),
		phone: string(),
		referral: string(),
		region: string(),
		tags: array<string>(),
	},
	(
		{
			aliases,
			bio,
			city,
			email,
			handle,
			id,
			inviteCode,
			name,
			nickname,
			phone,
			referral,
			region,
			tags,
		},
		{ idx, multiEntry, pk, uniq },
	) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxEmail").on(email),
		idx("idxBio").on(bio),
		uniq("uniqNameEmail").on(name, email),
		idx("idxEmailName").on(email, name),
		idx("idxCityEmail").on(city, email),
		idx("idxNameCity").on(name, city),
		idx("idxNameRegionNickname").on(name, region, nickname),
		idx("idxNameNickname").on(name, nickname),
		idx("idxNicknameEmail").on(nickname, email),
		idx("idxPhoneNickname").on(phone, nickname),
		idx("idxInviteCodeReferral").on(inviteCode, referral),
		uniq("uniqHandle").on(handle),
		idx("idxHandle").on(handle),
		multiEntry("tagsIdx").on(tags),
		idx("aliasesIdx").on(aliases),
	],
);

// Composite PK: leftmost member is queryable, later members require a scan
const TenantTable = createTable(
	"tenant",
	{ email: string(), tenant: string() },
	({ email, tenant }, { pk }) => [pk().on(tenant, email)],
);

const idxName = PlanningTable.skMap.get("idxName");
const idxEmail = PlanningTable.skMap.get("idxEmail");
const idxCityEmail = PlanningTable.skMap.get("idxCityEmail");
const idxBio = PlanningTable.skMap.get("idxBio");
const idxNicknameEmail = PlanningTable.skMap.get("idxNicknameEmail");
const idxHandle = PlanningTable.skMap.get("idxHandle");
const uniqHandle = PlanningTable.skMap.get("uniqHandle");
const tagsIdx = PlanningTable.skMap.get("tagsIdx");
const uniqNameEmail = PlanningTable.skMap.get("uniqNameEmail");
const idxEmailName = PlanningTable.skMap.get("idxEmailName");
const idxNameCity = PlanningTable.skMap.get("idxNameCity");
const idxNameRegionNickname = PlanningTable.skMap.get("idxNameRegionNickname");
const idxPhoneNickname = PlanningTable.skMap.get("idxPhoneNickname");
const idxInviteCodeReferral = PlanningTable.skMap.get("idxInviteCodeReferral");
const aliasesIdx = PlanningTable.skMap.get("aliasesIdx");

// Factories type-reject nullable columns and negated forms, and `like` returns an AndCondition | LikeCondition union, so those cases construct the condition classes directly
const { and, custom, eq, gt, has, hasBetween, hasGt, hasLt, inArray, isNull } =
	QueryConditionMethods;

describe(getBestIndexForValueComparisonCondition, () => {
	describe("shape ladder", () => {
		it("prefers a non-composite index over every composite candidate", () => {
			// idxName over uniqNameEmail / idxNameCity (leftmost) and idxEmailName (mid)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.name, "x"),
			);

			expect(result?.index_).toBe(idxName);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("prefers a non-composite index over a composite-leftmost one", () => {
			// idxEmail over idxEmailName (leftmost), uniqNameEmail / idxCityEmail / idxNicknameEmail (mid)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.email, "x"),
			);

			expect(result?.index_).toBe(idxEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("prefers composite-leftmost over a mid-position composite", () => {
			// idxCityEmail (city leftmost) over idxNameCity (city mid)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.city, "x"),
			);

			expect(result?.index_).toBe(idxCityEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("marks a mid-position composite as mustScan_ when it is the only candidate", () => {
			const result = getBestIndexForValueComparisonCondition(
				eq(TenantTable.c.email, "a@b.c"),
			);

			expect(result?.index_).toBe(TenantTable.pk);
			expect(result?.mustScan_).toBe(true);
		});

		it("treats a composite PK's leftmost member as directly queryable", () => {
			const result = getBestIndexForValueComparisonCondition(
				eq(TenantTable.c.tenant, "acme"),
			);

			expect(result?.index_).toBe(TenantTable.pk);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("treats a single-column PK as an ordinary non-composite candidate", () => {
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.id, 1),
			);

			expect(result?.index_).toBe(PlanningTable.pk);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("routes gt through the same ladder", () => {
			const result = getBestIndexForValueComparisonCondition(
				gt(PlanningTable.c.city, "m"),
			);

			expect(result?.index_).toBe(idxCityEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("routes lt through the same ladder", () => {
			const result = getBestIndexForValueComparisonCondition(
				new LessThanCondition(PlanningTable.c.city, "m", false),
			);

			expect(result?.index_).toBe(idxCityEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("routes range through the same ladder", () => {
			const result = getBestIndexForValueComparisonCondition(
				new RangeCondition(
					new GreaterThanCondition(PlanningTable.c.bio, "a", true),
					new LessThanCondition(PlanningTable.c.bio, "z", true),
				),
			);

			expect(result?.index_).toBe(idxBio);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("routes positive inArray through the same ladder", () => {
			const result = getBestIndexForValueComparisonCondition(
				inArray(PlanningTable.c.name, ["x", "y"]),
			);

			expect(result?.index_).toBe(idxName);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("returns undefined when the column has no indexes", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					eq(PlanningTable.c.comment, "x"),
				),
			).toBeUndefined();
		});
	});

	describe("sorting awareness", () => {
		const { asc, desc } = QueryOrderMethods;

		it("prefers a sorting-satisfying composite over a non-composite when sorting is requested", () => {
			// idxNameCity is the only candidate satisfying orderBy(name, city)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.name, "x"),
				[asc(PlanningTable.c.name), asc(PlanningTable.c.city)],
			);

			expect(result?.index_).toBe(idxNameCity);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("keeps the shape-ladder winner when every candidate satisfies the sorting", () => {
			// Both idxName and idxNameCity satisfy orderBy(name); shape decides
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.name, "x"),
				[asc(PlanningTable.c.name)],
			);

			expect(result?.index_).toBe(idxName);
		});

		it("prefers a sorting-satisfying composite over a composite-leftmost one", () => {
			// idxEmailName is the only candidate satisfying orderBy(email, name)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.email, "x"),
				[asc(PlanningTable.c.email), asc(PlanningTable.c.name)],
			);

			expect(result?.index_).toBe(idxEmailName);
		});

		it("mixed directions satisfy nothing, so shape decides", () => {
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.name, "x"),
				[asc(PlanningTable.c.name), desc(PlanningTable.c.city)],
			);

			expect(result?.index_).toBe(idxName);
		});

		it("a scan-only condition still prefers a sorting-satisfying index", () => {
			// A pre-sorted scan keeps its order through the residual filter
			const result = getBestIndexForValueComparisonCondition(
				new LikeCondition(PlanningTable.c.name, /x/, true),
				[asc(PlanningTable.c.name), asc(PlanningTable.c.city)],
			);

			expect(result?.index_).toBe(idxNameCity);
			expect(result?.mustScan_).toBe(true);
		});
	});

	describe("uniqueness is not a ranking factor", () => {
		it("resolves a unique-vs-regular same-shape tie to either candidate", () => {
			// Both return identical rows since uniqueness is enforced at write time
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.handle, "x"),
			);

			expect(result?.mustScan_).toBeFalsy();
			expect(
				result?.index_ === uniqHandle || result?.index_ === idxHandle,
			).toBe(true);
		});
	});

	describe("nullable sweep", () => {
		it("sweeps a composite with a nullable other member", () => {
			// idxPhoneNickname is phone's only index
			expect(
				getBestIndexForValueComparisonCondition(eq(PlanningTable.c.phone, "x")),
			).toBeUndefined();
		});

		it("sweeps a mid-position composite with a nullable first member", () => {
			// idxInviteCodeReferral is referral's only index; rows with a null inviteCode are absent from it
			expect(
				getBestIndexForValueComparisonCondition(
					eq(PlanningTable.c.referral, "x"),
				),
			).toBeUndefined();
		});

		it("sweeps a mid-position composite with a nullable trailing member", () => {
			// idxNameRegionNickname is region's only index; rows with a null nickname are absent from it
			expect(
				getBestIndexForValueComparisonCondition(
					eq(PlanningTable.c.region, "x"),
				),
			).toBeUndefined();
		});

		it("exempts the queried column itself", () => {
			// Rows absent from idxNicknameEmail have a null nickname, which eq(nickname) never matches
			const result = getBestIndexForValueComparisonCondition(
				new EqualityCondition(PlanningTable.c.nickname, "x"),
			);

			expect(result?.index_).toBe(idxNicknameEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("never serves mid members of a nullable-first-member composite", () => {
			// idxNicknameEmail's nullable lead drops rows with a null nickname, which can still match eq(email)
			const result = getBestIndexForValueComparisonCondition(
				eq(PlanningTable.c.email, "x"),
			);

			expect(result?.index_).not.toBe(idxNicknameEmail);
		});
	});

	describe("like", () => {
		// Prefix-string likes desugar to gt/lt in the factory, so only regex likes reach the planner
		it("returns the index with mustScan_", () => {
			const fromNonComposite = getBestIndexForValueComparisonCondition(
				new LikeCondition(PlanningTable.c.bio, /x/),
			);

			expect(fromNonComposite?.index_).toBe(idxBio);
			expect(fromNonComposite?.mustScan_).toBe(true);

			const fromCompositeLeftmost = getBestIndexForValueComparisonCondition(
				new LikeCondition(PlanningTable.c.city, /x/),
			);

			expect(fromCompositeLeftmost?.index_).toBe(idxCityEmail);
			expect(fromCompositeLeftmost?.mustScan_).toBe(true);
		});

		it("serves a nullable queried column (scan-only conditions are exempt as the focus)", () => {
			// inviteCode is nullable and its only index's other member (referral) is non-nullable
			const result = getBestIndexForValueComparisonCondition(
				new LikeCondition(PlanningTable.c.inviteCode, /x/),
			);

			expect(result?.index_).toBe(idxInviteCodeReferral);
			expect(result?.mustScan_).toBe(true);
		});

		it("still applies the nullable sweep", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new LikeCondition(PlanningTable.c.phone, /x/),
				),
			).toBeUndefined();
		});

		it("serves negated like via an index scan (null rows are excluded under the current semantics)", () => {
			const result = getBestIndexForValueComparisonCondition(
				new LikeCondition(PlanningTable.c.bio, /x/, true),
			);

			expect(result?.index_).toBe(idxBio);
			expect(result?.mustScan_).toBe(true);
		});

		it("negated like still applies the nullable sweep", () => {
			// Rows with a null nickname are absent from idxPhoneNickname yet still match notLike(phone)
			expect(
				getBestIndexForValueComparisonCondition(
					new LikeCondition(PlanningTable.c.phone, /x/, true),
				),
			).toBeUndefined();
		});

		it("returns undefined when the column has no index", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new LikeCondition(PlanningTable.c.comment, /x/),
				),
			).toBeUndefined();
		});
	});

	describe("isNull", () => {
		it("notIsNull uses the composite-leftmost index without mustScan_", () => {
			// Rows present in idxNicknameEmail are exactly the notNull(nickname) rows
			const result = getBestIndexForValueComparisonCondition(
				new IsNullCondition(PlanningTable.c.nickname, true),
			);

			expect(result?.index_).toBe(idxNicknameEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("positive isNull uses the same index without mustScan_", () => {
			// Rows absent from idxNicknameEmail are exactly the null-nickname rows, servable by a keys difference downstream
			const result = getBestIndexForValueComparisonCondition(
				new IsNullCondition(PlanningTable.c.nickname, false),
			);

			expect(result?.index_).toBe(idxNicknameEmail);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("positive isNull on a mid-position member omits mustScan_", () => {
			const result = getBestIndexForValueComparisonCondition(
				new IsNullCondition(TenantTable.c.email, false),
			);

			expect(result?.index_).toBe(TenantTable.pk);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("notIsNull on a mid-position member omits mustScan_", () => {
			const result = getBestIndexForValueComparisonCondition(
				new IsNullCondition(TenantTable.c.email, true),
			);

			expect(result?.index_).toBe(TenantTable.pk);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("multiEntry never serves isNull (an empty array is absent from the index but is not null)", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.tags, false),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.tags, true),
				),
			).toBeUndefined();
		});

		it("returns undefined for both polarities when the column has no index", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.comment, true),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.comment, false),
				),
			).toBeUndefined();
		});

		it("returns undefined when every candidate is swept (nullable other member)", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.phone, false),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new IsNullCondition(PlanningTable.c.phone, true),
				),
			).toBeUndefined();
		});
	});

	describe("negation scan routes", () => {
		it("serves negated inArray via an index scan, never lowered to a key range", () => {
			const result = getBestIndexForValueComparisonCondition(
				new InArrayCondition(PlanningTable.c.name, ["x"], true),
			);

			expect(result?.index_).toBe(idxName);
			expect(result?.mustScan_).toBe(true);
		});

		it("negated has* returns undefined when only a multiEntry index exists (empty-array rows are absent from it)", () => {
			const tags = PlanningTable.c.tags;

			expect(
				getBestIndexForValueComparisonCondition(
					new HasCondition(tags, "x", true),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new HasGreaterThanCondition(tags, "m", false, true),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new HasLessThanCondition(tags, "m", false, true),
				),
			).toBeUndefined();
			expect(
				getBestIndexForValueComparisonCondition(
					new HasBetweenCondition(
						new HasGreaterThanCondition(tags, "m", false),
						new HasLessThanCondition(tags, "z", false),
						true,
					),
				),
			).toBeUndefined();
		});

		it("negated has* scans a regular index on the array column", () => {
			const result = getBestIndexForValueComparisonCondition(
				new HasCondition(PlanningTable.c.aliases, "x", true),
			);

			expect(result?.index_).toBe(aliasesIdx);
			expect(result?.mustScan_).toBe(true);
		});

		it("negated has* returns undefined without any index", () => {
			expect(
				getBestIndexForValueComparisonCondition(
					new HasCondition(PlanningTable.c.mentions, "x", true),
				),
			).toBeUndefined();
		});
	});

	describe("custom", () => {
		it("returns undefined in both polarities", () => {
			// The callback may test for null, and indexes contain no null rows
			const alwaysTrue = () => true;

			expect(
				getBestIndexForValueComparisonCondition(
					custom(PlanningTable.c.name, alwaysTrue),
				),
			).toBeUndefined();
			// The factory has no negated form
			expect(
				getBestIndexForValueComparisonCondition(
					new CustomCondition(PlanningTable.c.name, alwaysTrue, true),
				),
			).toBeUndefined();
		});
	});

	describe("has*", () => {
		it("has uses the multiEntry index", () => {
			const result = getBestIndexForValueComparisonCondition(
				has(PlanningTable.c.tags, "x"),
			);

			expect(result?.index_).toBe(tagsIdx);
			expect(result?.mustScan_).toBeFalsy();
		});

		it("hasGt, hasLt and hasBetween use the multiEntry index", () => {
			const tags = PlanningTable.c.tags;

			expect(
				getBestIndexForValueComparisonCondition(hasGt(tags, "m"))?.index_,
			).toBe(tagsIdx);
			expect(
				getBestIndexForValueComparisonCondition(hasLt(tags, "m"))?.index_,
			).toBe(tagsIdx);
			expect(
				getBestIndexForValueComparisonCondition(hasBetween(tags, "m", "z"))
					?.index_,
			).toBe(tagsIdx);
		});

		it("returns undefined for an array column without a multiEntry index", () => {
			// mentions has no index at all
			expect(
				getBestIndexForValueComparisonCondition(
					has(PlanningTable.c.mentions, "x"),
				),
			).toBeUndefined();
		});

		it("skips a regular index on an array column (only multiEntry serves has*)", () => {
			// aliases has a regular index (aliasesIdx) but has* can't use it
			expect(
				getBestIndexForValueComparisonCondition(
					has(PlanningTable.c.aliases, "x"),
				),
			).toBeUndefined();
		});
	});
});

describe(getBestIndexForAndCondition, () => {
	it("early-returns a unique non-composite index for an equality focus", () => {
		const result = getBestIndexForAndCondition(
			and(eq(PlanningTable.c.handle, "x"), eq(PlanningTable.c.city, "y")),
		);

		expect(result?.index_).toBe(uniqHandle);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});

	it("a fully fulfilled composite unique key is most-cardinal", () => {
		const result = getBestIndexForAndCondition(
			and(eq(PlanningTable.c.name, "x"), eq(PlanningTable.c.email, "y")),
		);

		expect(result?.index_).toBe(uniqNameEmail);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
	});

	it("most-cardinal beats higher absorption", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.handle, "x"),
				eq(PlanningTable.c.name, "n"),
				eq(PlanningTable.c.city, "c"),
			),
		);

		expect(result?.index_).toBe(uniqHandle);
		expect(result?.matched_).toHaveLength(1);
	});

	it("absorbs the most conditions when no unique candidate exists (positive inArray chains too)", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.name, "n"),
				inArray(PlanningTable.c.city, ["c1", "c2"]),
			),
		);

		expect(result?.index_).toBe(idxNameCity);
		expect(result?.matched_).toHaveLength(2);
	});

	it("fully absorbs a two-column composite PK", () => {
		const result = getBestIndexForAndCondition(
			and(eq(TenantTable.c.tenant, "acme"), eq(TenantTable.c.email, "a@b.c")),
		);

		expect(result?.index_).toBe(TenantTable.pk);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(0);
	});

	it("disqualifies a composite whose unbound nullable member is only null-matched", () => {
		// idxPhoneNickname would need an unbound nickname sweep; positive isNull seeks the absent rows
		const result = getBestIndexForAndCondition(
			and(eq(PlanningTable.c.phone, "x"), isNull(PlanningTable.c.nickname)),
		);

		expect(result?.index_).not.toBe(idxPhoneNickname);
		expect(result?.index_).toBe(idxNicknameEmail);
	});

	it("exempts an unbound nullable member covered by a null-excluding sibling", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.phone, "x"),
				new LikeCondition(PlanningTable.c.nickname, /y/, true),
			),
		);

		expect(result?.index_).toBe(idxPhoneNickname);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});

	it("exempts via a negated inArray sibling, falling back to an empty-chain scan", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.referral, "r"),
				new InArrayCondition(PlanningTable.c.inviteCode, ["a"], true),
			),
		);

		expect(result?.index_).toBe(idxInviteCodeReferral);
		expect(result?.mustScan_).toBe(true);
		expect(result?.matched_).toHaveLength(0);
	});

	it("a terminal range skips its own member in the sweep and the tail is exemptable", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.name, "n"),
				gt(PlanningTable.c.region, "m"),
				new LikeCondition(PlanningTable.c.nickname, /y/, true),
			),
		);

		expect(result?.index_).toBe(idxNameRegionNickname);
		expect(result?.matched_).toHaveLength(2);
		expect(result?.filter_).toHaveLength(1);
	});

	it("disqualifies the same composite when the tail has no null-excluding condition", () => {
		const result = getBestIndexForAndCondition(
			and(eq(PlanningTable.c.name, "n"), gt(PlanningTable.c.region, "m")),
		);

		expect(result?.index_).toBe(idxName);
		expect(result?.index_).not.toBe(idxNameRegionNickname);
	});

	it("prefers a queryable candidate over a mustScan_ candidate", () => {
		const result = getBestIndexForAndCondition(
			and(
				new LikeCondition(PlanningTable.c.bio, /x/),
				eq(PlanningTable.c.name, "n"),
			),
		);

		expect(result?.index_).toBe(idxName);
		expect(result?.mustScan_).toBeFalsy();
	});

	it("compares absorption between two mustScan_ candidates", () => {
		const result = getBestIndexForAndCondition(
			and(
				new LikeCondition(PlanningTable.c.name, /x/),
				gt(PlanningTable.c.region, "m"),
				new LikeCondition(PlanningTable.c.nickname, /y/, true),
			),
		);

		expect(result?.index_).toBe(idxName);
		expect(result?.mustScan_).toBe(true);
	});

	it("serves a positive has* focus from the multiEntry index", () => {
		const result = getBestIndexForAndCondition(
			and(has(PlanningTable.c.tags, "x"), eq(PlanningTable.c.name, "n")),
		);

		expect(result?.index_).toBe(tagsIdx);
	});

	it("a negated has* focus scans a regular index but loses to a queryable sibling", () => {
		const result = getBestIndexForAndCondition(
			and(
				eq(PlanningTable.c.name, "n"),
				new HasCondition(PlanningTable.c.aliases, "x", true),
			),
		);

		expect(result?.index_).toBe(idxName);
	});

	it("a custom focus contributes no candidate", () => {
		const result = getBestIndexForAndCondition(
			and(
				custom(PlanningTable.c.name, () => true),
				eq(PlanningTable.c.city, "c"),
			),
		);

		expect(result?.index_).toBe(idxCityEmail);
		expect(result?.matched_).toHaveLength(1);
		expect(result?.filter_).toHaveLength(1);
	});
});
