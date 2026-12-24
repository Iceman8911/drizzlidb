import { describe, expect, it } from "bun:test";
import { isValidAdapterKey } from "@/adapter/shared";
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
import { getIdealIndexForEqualityishCondition } from "../ideal-index/equalityish-condition";
import { createQueryPlanFromEqualityishCondition } from "./equalityish-condition";
import { convertIndexToIndexTarget } from "./shared";

const { desc } = QueryOrderMethods;
const { eq, inArray } = QueryConditionMethods;

const T = createTable(
	"pgEq_t",
	{
		city: string(),
		email: string(),
		id: number(),
		name: string(),
		plain: string(),
		region: string(),
		tier: string().enum("a", "b", "c"),
	},
	({ id, name, email, region, city, tier }, { idx, pk, uniq }) => [
		pk().on(id),
		idx("idxName").on(name),
		uniq("uniqEmail").on(email),
		idx("idxRegionCity").on(region, city),
		idx("idxTierCity").on(tier, city),
	],
);

const idxName = T.skMap.get("idxName");
const uniqEmail = T.skMap.get("uniqEmail");
const idxRegionCity = T.skMap.get("idxRegionCity");
const idxTierCity = T.skMap.get("idxTierCity");

const createPlan = createQueryPlanFromEqualityishCondition;

describe(createQueryPlanFromEqualityishCondition, () => {
	it("builds a point lookup for eq on the primary key", () => {
		const plan = createPlan({ highRowCost_: false, query_: eq(T.c.id, 1) });

		expect(plan.type_).toBe("point-lookup");
		if (plan.type_ !== "point-lookup")
			throw new Error("expected plan.type_ to be point-lookup");

		expect(plan.key_).toBe(1);
		expect(plan.sort_).toBe("next");
		expect(plan.target_.kind_).toBe("primary");
		expect(plan.target_.keyPath_).toEqual(["id"]);
	});

	it("builds a point lookup for eq on a unique secondary index", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: eq(T.c.email, "e"),
		});

		expect(plan.type_).toBe("point-lookup");
		if (plan.type_ !== "point-lookup")
			throw new Error("expected plan.type_ to be point-lookup");

		expect(plan.key_).toBe("e");
		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.unique_).toBe(true);
		expect(plan.target_.name_).toBe(uniqEmail.name);
	});

	it("builds a prefix lookup for eq on a non-unique index", () => {
		const plan = createPlan({ highRowCost_: false, query_: eq(T.c.name, "n") });

		expect(plan).toStrictEqual({
			key_: "n",
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "prefix-lookup",
		});
	});

	it("converts the ideal padded composite range into a closed-bounds range-query plan", () => {
		const query = eq(T.c.region, "r");
		const ideal = getIdealIndexForEqualityishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		const idealRange = ideal.ranges_[0];
		if (
			typeof idealRange !== "object" ||
			idealRange === null ||
			!("gt" in idealRange) ||
			!("lt" in idealRange)
		)
			throw new Error(
				"expected idealRange to be an object and idealRange to be non-null and idealRange to have gt and idealRange to have lt",
			);

		expect(plan.range_).toEqual({
			gt: { key: idealRange.gt, open: false },
			lt: { key: idealRange.lt, open: false },
		});
		expect(plan.sort_).toBe(ideal.sort_);
		expect(plan.target_).toEqual(convertIndexToIndexTarget(idxRegionCity));
	});

	it("converts the ideal enumerated keys into prefix-lookup union sub-plans", () => {
		const query = eq(T.c.city, "b");
		const ideal = getIdealIndexForEqualityishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be union-of-rows and ideal?.mode_ to be query",
			);

		expect(plan.dedupe_).toBe(false);
		expect(plan.plans_).toHaveLength(ideal.ranges_.length);

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("prefix-lookup");
			if (subPlan.type_ !== "prefix-lookup")
				throw new Error("expected subPlan.type_ to be prefix-lookup");

			expect(ideal.ranges_[i]).toEqual(subPlan.key_);
			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(subPlan.target_.name_).toBe(idxTierCity.name);
		}
	});

	it("converts the ideal padded ranges into range-query union sub-plans", () => {
		const query = inArray(T.c.region, ["r1", "r2"]);
		const ideal = getIdealIndexForEqualityishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be union-of-rows and ideal?.mode_ to be query",
			);

		expect(plan.plans_).toHaveLength(ideal.ranges_.length);

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("range-query");
			if (subPlan.type_ !== "range-query")
				throw new Error("expected subPlan.type_ to be range-query");

			const idealRange = ideal.ranges_[i];
			if (!idealRange || isValidAdapterKey(idealRange)) throw "";

			expect(subPlan.range_).toEqual({
				gt: { key: idealRange.gt, open: false },
				lt: { key: idealRange.lt, open: false },
			});
			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(subPlan.target_.name_).toBe(idxRegionCity.name);
		}
	});

	it("unions point lookups for inArray on a unique target, deferring to highRowCost_", () => {
		const plan = createPlan({
			highRowCost_: true,
			query_: inArray(T.c.email, ["e1", "e2"]),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.dedupe_).toBe(false);
		expect(plan.keysFirst_).toBe(true);

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("point-lookup");
			if (subPlan.type_ !== "point-lookup")
				throw new Error("expected subPlan.type_ to be point-lookup");

			expect(subPlan.key_).toBe(`e${i + 1}`);
		}
	});

	it("unions prefix lookups for inArray on a non-unique target", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: inArray(T.c.name, ["n1", "n2"]),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("prefix-lookup");
			if (subPlan.type_ !== "prefix-lookup")
				throw new Error("expected subPlan.type_ to be prefix-lookup");

			expect(subPlan.key_).toBe(`n${i + 1}`);
			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(subPlan.target_.name_).toBe(idxName.name);
		}
	});

	it("falls back to an index scan with residual filtering for negated inArray", () => {
		const query = new InArrayCondition(T.c.name, ["n"], true);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "index-scan",
		});
	});

	it("scans the ideal index with residual filtering when forceScan_ is set", () => {
		const query = eq(T.c.name, "n");
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: query,
		});

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "index-scan",
		});
	});

	it("full scans when no relevant index exists", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: eq(T.c.plain, "x"),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("delegates a matching desc orderBy to the ideal index's sorting criteria", () => {
		const orderBy: AtLeastOneOrderByCondition = [desc(T.c.name)];
		const query = eq(T.c.name, "n");
		const ideal = getIdealIndexForEqualityishCondition(query, orderBy);
		const plan = createPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: query,
		});

		if (ideal?.mode_ !== "query")
			throw new Error("expected ideal?.mode_ to be query");

		expect(plan.type_).not.toBe("full-scan");
		expect(plan.sort_).toBe(ideal.sort_);
	});
});
