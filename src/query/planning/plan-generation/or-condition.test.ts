import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	CustomCondition,
	IsNullCondition,
	LikeCondition,
	OrCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { createQueryPlanFromOrCondition } from "./or-condition";

const { asc, desc } = QueryOrderMethods;
const { and, eq, gt, inArray, lt, or } = QueryConditionMethods;

const T = createTable(
	"pgOr_t",
	{
		bio: string(),
		city: string(),
		email: string(),
		id: number(),
		name: string(),
		plain: string(),
	},
	({ id, name, city, email, bio }, { idx, pk }) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxCity").on(city),
		idx("idxEmail").on(email),
		idx("idxBio").on(bio),
	],
);

const idxName = T.skMap.get("idxName");
const idxCity = T.skMap.get("idxCity");

const createPlan = createQueryPlanFromOrCondition;

describe(createQueryPlanFromOrCondition, () => {
	it("unions probe plans from different targets, deduping for safety", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: or(eq(T.c.name, "a"), eq(T.c.city, "c")),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.dedupe_).toBe(true);
		expect(plan.keysFirst_).toBe(false);
		expect(plan.sort_).toBe("next");

		const expectedTargets: string[] = [idxName.name, idxCity.name];
		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("prefix-lookup");
			if (subPlan.type_ !== "prefix-lookup")
				throw new Error("expected subPlan.type_ to be prefix-lookup");

			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(expectedTargets[i]).toBe(subPlan.target_.name_);
		}
	});

	it("returns a single surviving plan directly instead of wrapping it in a union", () => {
		const plan = createPlan({ highRowCost_: false, query_: or(eq(T.c.id, 1)) });

		expect(plan.type_).toBe("point-lookup");
		if (plan.type_ !== "point-lookup")
			throw new Error("expected plan.type_ to be point-lookup");

		expect(plan.key_).toBe(1);
		expect(plan.sort_).toBe("next");
		expect(plan).toHaveProperty("dir_", "next");
		expect(plan.target_.kind_).toBe("primary");
		if (plan.target_.kind_ !== "primary")
			throw new Error("expected plan.target_.kind_ to be primary");

		expect(plan.target_.keyPath_).toEqual(["id"]);
	});

	it("poisons the whole or() into a full scan when any branch full scans", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: or(eq(T.c.name, "a"), eq(T.c.plain, "x")),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("unions index scans when forceScan_ is set", () => {
		const plan = createPlan({
			forceScan_: true,
			highRowCost_: false,
			query_: or(eq(T.c.name, "a"), eq(T.c.city, "c")),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.dedupe_).toBe(true);
		expect(plan.keysFirst_).toBe(false);
		expect(plan.sort_).toBe("next");

		const expectedTargets: string[] = [idxName.name, idxCity.name];
		for (const [i, subPlan] of plan.plans_.entries()) {
			expect(subPlan.type_).toBe("index-scan");
			if (subPlan.type_ !== "index-scan")
				throw new Error("expected subPlan.type_ to be index-scan");

			expect(subPlan.target_.kind_).toBe("secondary");
			if (subPlan.target_.kind_ !== "secondary")
				throw new Error("expected subPlan.target_.kind_ to be secondary");

			expect(expectedTargets[i]).toBe(subPlan.target_.name_);
		}
	});

	it("flattens residual-free nested unions into a single level", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: or(or(eq(T.c.name, "a"), eq(T.c.city, "c")), eq(T.c.email, "e")),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.plans_.map(({ type_ }) => type_)).toStrictEqual([
			"prefix-lookup",
			"prefix-lookup",
			"prefix-lookup",
		]);
	});

	it("keeps nested unions that carry residual filters", () => {
		const custom = new CustomCondition(T.c.bio, () => true);
		const plan = createPlan({
			highRowCost_: false,
			query_: or(
				and(inArray(T.c.name, ["n1", "n2"]), custom),
				eq(T.c.email, "e"),
			),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		const [nestedUnion, emailProbe] = plan.plans_;
		expect(nestedUnion?.type_).toBe("union-of-rows");
		expect(emailProbe?.type_).toBe("prefix-lookup");
		if (nestedUnion?.type_ !== "union-of-rows")
			throw new Error("expected nestedUnion?.type_ to be union-of-rows");

		expect(nestedUnion.residual_?.length).toBe(1);
	});

	it("delegates the scan direction when every branch agrees", () => {
		const orderBy: AtLeastOneOrderByCondition = [desc(T.c.name)];
		const plan = createPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: or(gt(T.c.name, "a"), lt(T.c.name, "z")),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.sort_).toBe("prev");
		expect(
			plan.plans_.every((subPlan) =>
				subPlan.type_ === "range-query" || subPlan.type_ === "prefix-lookup"
					? subPlan.dir_ === "prev"
					: true,
			),
		).toBe(true);
	});

	it("sorts in-memory when branches disagree on the delegated order", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		const plan = createPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: or(gt(T.c.name, "a"), gt(T.c.city, "c")),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.sort_).toEqual(orderBy);
	});

	it("merges index scans sharing the same target into one scan with an OR residual", () => {
		const like = new LikeCondition(T.c.name, /x/);
		const custom = new CustomCondition(T.c.name, () => true);
		const plan = createPlan({
			highRowCost_: false,
			query_: or(like, custom),
		});

		expect(plan.type_).toBe("index-scan");
		if (plan.type_ !== "index-scan")
			throw new Error("expected plan.type_ to be index-scan");

		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.name_).toBe(idxName.name);
		expect(plan.residual_?.length).toBe(1);
		expect(
			plan.residual_?.[0] instanceof OrCondition
				? plan.residual_[0].conditions_.size
				: 0,
		).toBe(2);
	});

	it("absorbs probes on the same target into an index scan's residual", () => {
		const like = new LikeCondition(T.c.name, /x/);
		const eqCondition = eq(T.c.name, "n");
		const plan = createPlan({
			highRowCost_: false,
			query_: or(like, eqCondition),
		});

		expect(plan.type_).toBe("index-scan");
		if (plan.type_ !== "index-scan")
			throw new Error("expected plan.type_ to be index-scan");

		expect(plan.target_.kind_).toBe("secondary");
		if (plan.target_.kind_ !== "secondary")
			throw new Error("expected plan.target_.kind_ to be secondary");

		expect(plan.target_.name_).toBe(idxName.name);
		expect(
			plan.residual_?.[0] instanceof OrCondition
				? plan.residual_[0].conditions_.size
				: 0,
		).toBe(2);
	});

	it("never absorbs combination sub-plans into index scans", () => {
		const like = new LikeCondition(T.c.name, /x/);
		const plan = createPlan({
			highRowCost_: false,
			query_: or(like, new IsNullCondition(T.c.name)),
		});

		expect(plan.type_).toBe("union-of-rows");
		if (plan.type_ !== "union-of-rows")
			throw new Error("expected plan.type_ to be union-of-rows");

		expect(plan.plans_.map(({ type_ }) => type_)).toStrictEqual([
			"index-scan",
			"diff-of-rows",
		]);

		const [, diff] = plan.plans_;
		if (diff?.type_ !== "diff-of-rows")
			throw new Error("expected diff?.type_ to be diff-of-rows");

		expect(diff.minuend_.type_).toBe("index-scan");
		if (diff.minuend_.type_ !== "index-scan")
			throw new Error("expected diff.minuend_.type_ to be index-scan");
		expect(diff.minuend_.target_.kind_).toBe("primary");

		expect(diff.subtrahend_.type_).toBe("index-scan");
		if (diff.subtrahend_.type_ !== "index-scan")
			throw new Error("expected diff.subtrahend_.type_ to be index-scan");

		expect(diff.subtrahend_.target_.kind_).toBe("secondary");
		if (diff.subtrahend_.target_.kind_ !== "secondary")
			throw new Error(
				"expected diff.subtrahend_.target_.kind_ to be secondary",
			);

		expect(diff.subtrahend_.target_.name_).toBe(idxName.name);
	});
});
