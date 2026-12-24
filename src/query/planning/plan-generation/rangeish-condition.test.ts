import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	QueryConditionMethods,
	RangeCondition,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { getIdealIndexForRangeishCondition } from "../ideal-index/rangeish-condition";
import { createQueryPlanFromRangeishCondition } from "./rangeish-condition";
import { convertIndexToIndexTarget } from "./shared";

const { asc } = QueryOrderMethods;
const { gt, lt } = QueryConditionMethods;

const T = createTable(
	"pgRange_t",
	{
		boundA: string(),
		id: number(),
		loose: string(),
		plainB: string(),
		plainC: string(),
		plainD: string(),
		regionB: string(),
		tierB: string().enum("a", "b", "c"),
		tierC: string().enum("a", "b", "c"),
	},
	(
		{ id, boundA, regionB, tierB, plainB, plainC, tierC, plainD },
		{ idx, pk },
	) => [
		pk().on(id),
		idx("idxA").on(boundA),
		idx("idxRegionTier").on(regionB, tierB),
		idx("idxPlainPair").on(plainB, plainC),
		idx("idxTierCD").on(tierC, plainD),
		idx("idxPlain").on(plainB),
	],
);

const idxA = T.skMap.get("idxA");
const idxPlainPair = T.skMap.get("idxPlainPair");
const idxTierCD = T.skMap.get("idxTierCD");
const idxPlain = T.skMap.get("idxPlain");

const createPlan = createQueryPlanFromRangeishCondition;

describe(createQueryPlanFromRangeishCondition, () => {
	it("forwards the ideal single range into a range-query plan on the converted target", () => {
		const query = gt(T.c.boundA, "m");
		const ideal = getIdealIndexForRangeishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.ranges_[0]);
		expect(plan.sort_).toBe(ideal.sort_);
		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.name_).toBe(idxA.name);
		expect(plan.target_.keyPath_).toEqual(["boundA"]);
	});

	it("forwards two-sided ranges for RangeCondition inputs", () => {
		const query = new RangeCondition(gt(T.c.boundA, "a"), lt(T.c.boundA, "z"));
		const ideal = getIdealIndexForRangeishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("range-query");
		if (plan.type_ !== "range-query" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be range-query and ideal?.mode_ to be query",
			);

		expect(plan.range_).toEqual(ideal.ranges_[0]);
	});

	it("unions the ideal multi-range enumeration verbatim, deduping for safety", () => {
		const query = gt(T.c.plainD, "m");
		const ideal = getIdealIndexForRangeishCondition(query);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows" || ideal?.mode_ !== "query")
			throw new Error(
				"expected plan.type_ to be union-of-rows and ideal?.mode_ to be query",
			);

		expect(plan.dedupe_).toBe(true);
		expect(plan.plans_).toHaveLength(ideal.ranges_.length);

		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("range-query");
			if (subPlan.type_ !== "range-query")
				throw new Error("expected subPlan.type_ to be range-query");

			expect(ideal.ranges_[i]).toEqual(subPlan.range_);
			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(subPlan.target_.name_).toBe(idxTierCD.name);
		}
	});

	it("falls back to an index scan with residual filtering when no range can be built", () => {
		const query = gt(T.c.plainC, "m");
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxPlainPair),
			type_: "index-scan",
		});
	});

	it("scans the ideal index with residual filtering when forceScan_ is set", () => {
		const query = gt(T.c.boundA, "m");
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: query,
		});

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxA),
			type_: "index-scan",
		});
	});

	it("full scans when no relevant index exists", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: gt(T.c.loose, "m"),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("keeps sorting in-memory when orderBy doesn't match the index", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.boundA)];
		const plan = createPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: gt(T.c.plainB, "m"),
		});

		expect(plan.type_).toBe("range-query");
		expect(plan.sort_).toEqual(orderBy);
		if (plan.type_ !== "range-query")
			throw new Error("expected plan.type_ to be range-query");

		expect(plan.target_).toEqual(convertIndexToIndexTarget(idxPlain));
	});
});
