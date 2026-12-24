import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	CustomCondition,
	InArrayCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { getIdealIndexForAndCondition } from "../ideal-index/and-condition";
import { createQueryPlanFromAndCondition } from "./and-condition";
import { convertIndexToIndexTarget } from "./shared";

const { asc } = QueryOrderMethods;
const { and, eq, has, inArray } = QueryConditionMethods;

const T = createTable(
	"pgAnd_t",
	{
		bio: string(),
		city: string(),
		email: string(),
		id: number(),
		name: string(),
		plain: string(),
		tags: array<string>(),
	},
	({ id, name, email, city, bio, tags }, { idx, multiEntry, pk, uniq }) => [
		pk().on(id),
		idx("idxName").on(name),
		uniq("uniqEmail").on(email),
		idx("idxNameCity").on(name, city),
		idx("idxBio").on(bio),
		multiEntry("tagsIdx").on(tags),
	],
);

const idxName = T.skMap.get("idxName");
const uniqEmail = T.skMap.get("uniqEmail");
const idxNameCity = T.skMap.get("idxNameCity");
const tagsIdx = T.skMap.get("tagsIdx");

const createPlan = createQueryPlanFromAndCondition;

describe(createQueryPlanFromAndCondition, () => {
	it("builds a single range query when one index satisfies the whole and()", () => {
		const query = and(eq(T.c.name, "n"), eq(T.c.city, "c"));
		const ideal = getIdealIndexForAndCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.ranges_[0]);
		expect(plan.residual_).toEqual(ideal.filter_);
		expect(plan.sort_).toBe(ideal.sort_);
		expect(plan.target_).toEqual(convertIndexToIndexTarget(idxNameCity));
	});

	it("keeps conditions with no probe on the chosen index as residual filters", () => {
		const custom = new CustomCondition(T.c.bio, () => true);
		const query = and(eq(T.c.name, "n"), custom);
		const ideal = getIdealIndexForAndCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.ranges_[0]);
		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.name_).toBe(idxName.name);
		expect(plan.residual_).toEqual([custom]);
	});

	it("unions multiple ranges, deferring keysFirst_ to highRowCost_", () => {
		const query = and(eq(T.c.name, "n"), inArray(T.c.city, ["c1", "c2"]));
		const ideal = getIdealIndexForAndCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be union-of-rows and ideal?.mode_ to be query",
			);

		expect(plan.dedupe_).toBe(false);
		expect(plan.keysFirst_).toBe(false);
		expect(plan.residual_).toEqual(ideal.filter_);
		expect(plan.plans_).toHaveLength(ideal.ranges_.length);

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("range-query");
			if (subPlan.type_ !== "range-query")
				throw new Error("expected subPlan.type_ to be range-query");

			const idealRange = ideal.ranges_[i];
			if (!idealRange) throw new Error("expected idealRange to be defined");

			expect(subPlan.range_).toEqual(idealRange);
			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(subPlan.target_.name_).toBe(idxNameCity.name);
		}
	});

	it("intersects residual probes into the chosen index's ranges when rows are expensive", () => {
		const plan = createPlan({
			highRowCost_: true,
			query_: and(eq(T.c.email, "e"), eq(T.c.name, "n")),
		});

		expect(plan.type_).toBe("intersection-of-rows");
		if (plan.type_ !== "intersection-of-rows")
			throw new Error("expected plan.type_ to be intersection-of-rows");

		expect(plan.residual_).toEqual([]);

		const [indexRanges, residualProbe] = plan.plans_;
		if (indexRanges?.type_ !== "union-of-rows" || !residualProbe)
			throw new Error(
				"expected indexRanges?.type_ to be union-of-rows and residualProbe to be defined",
			);

		expect(indexRanges.keysFirst_).toBe(true);
		expect(indexRanges.plans_.length).toBe(1);

		const [indexRange] = indexRanges.plans_;
		expect(indexRange?.type_).toBe("range-query");
		if (indexRange?.type_ !== "range-query")
			throw new Error("expected indexRange?.type_ to be range-query");

		expect(indexRange.target_.kind_).toBe("secondary");
		if (indexRange.target_.kind_ !== "secondary")
			throw new Error("expected indexRange.target_.kind_ to be secondary");

		expect(indexRange.target_.name_).toBe(uniqEmail.name);

		expect(residualProbe.type_).toBe("range-query");
		if (residualProbe.type_ !== "range-query")
			throw new Error("expected residualProbe.type_ to be range-query");

		expect(residualProbe.target_.kind_).toBe("secondary");
		if (residualProbe.target_.kind_ !== "secondary")
			throw new Error("expected residualProbe.target_.kind_ to be secondary");

		expect(residualProbe.target_.name_).toBe(idxName.name);
	});

	it("probes has() filters on their multiEntry index into the intersection", () => {
		const plan = createPlan({
			highRowCost_: true,
			query_: and(eq(T.c.email, "e"), has(T.c.tags, "x")),
		});

		expect(plan.type_).toBe("intersection-of-rows");
		if (plan.type_ !== "intersection-of-rows")
			throw new Error("expected plan.type_ to be intersection-of-rows");

		const [indexRanges, residualProbe] = plan.plans_;
		if (indexRanges?.type_ !== "union-of-rows" || !residualProbe) throw "";

		expect(residualProbe.type_).toBe("range-query");
		if (residualProbe.type_ !== "range-query")
			throw new Error("expected residualProbe.type_ to be range-query");

		expect(residualProbe.range_).toEqual({ only: "x" });
		expect(residualProbe.target_.kind_).toBe("secondary");
		if (residualProbe.target_.kind_ !== "secondary")
			throw new Error("expected residualProbe.target_.kind_ to be secondary");

		expect(residualProbe.target_.multiEntry_).toBe(true);
		expect(residualProbe.target_.name_).toBe(tagsIdx.name);
	});

	it("keeps unprobeable conditions as intersection residuals", () => {
		const custom = new CustomCondition(T.c.bio, () => true);
		const plan = createPlan({
			highRowCost_: true,
			query_: and(eq(T.c.email, "e"), eq(T.c.name, "n"), custom),
		});

		expect(plan.type_).toBe("intersection-of-rows");
		if (plan.type_ !== "intersection-of-rows")
			throw new Error("expected plan.type_ to be intersection-of-rows");

		expect(plan.residual_).toEqual([custom]);
	});

	it("skips the intersection optimization when the sort is already free on the chosen index", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.email)];
		const query = and(eq(T.c.email, "e"), eq(T.c.name, "n"));
		const ideal = getIdealIndexForAndCondition(query, orderBy);
		const plan = createPlan({
			highRowCost_: true,
			orderBy_: orderBy,
			query_: query,
		});

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.ranges_[0]);
		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.name_).toBe(uniqEmail.name);
		expect(plan.residual_?.length).toBe(1);
	});

	it("never probes negated inArray(), keeping it as a residual filter", () => {
		const negatedInArray = new InArrayCondition(T.c.city, ["c"], true);
		const plan = createPlan({
			highRowCost_: true,
			query_: and(eq(T.c.name, "n"), negatedInArray),
		});

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query")
			throw new Error("expected plan.type_ to be range-query");

		expect(plan.residual_).toEqual([negatedInArray]);
	});

	it("falls back to an index scan when the and() only supports a scan", () => {
		const query = and(new CustomCondition(T.c.name, () => true));
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "index-scan",
		});
	});

	it("full scans when no condition can use an index", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: and(eq(T.c.plain, "x")),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("scans the ideal index with residual filtering when forceScan_ is set", () => {
		const query = and(eq(T.c.name, "n"), eq(T.c.city, "c"));
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: query,
		});

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxNameCity),
			type_: "index-scan",
		});
	});
});
