import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	IsNullCondition,
	LikeCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { createQueryPlanFromOtherValueComparisonCondition } from "./other-value-comparison-condition";
import { convertIndexToIndexTarget } from "./shared";

const { custom, isNull } = QueryConditionMethods;

const T = createTable(
	"pgOther_t",
	{
		id: number(),
		name: string(),
		nickname: string().nullable(),
		plain: string(),
	},
	({ id, name, nickname }, { idx, pk }) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxNickname").on(nickname),
	],
);

const idxName = T.skMap.get("idxName");
const idxNickname = T.skMap.get("idxNickname");

const createPlan = createQueryPlanFromOtherValueComparisonCondition;

describe(createQueryPlanFromOtherValueComparisonCondition, () => {
	it("scans the column's index with residual filtering for like()", () => {
		const query = new LikeCondition(T.c.name, /oh/);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "index-scan",
		});
	});

	it("scans the column's index with residual filtering for custom() on a non-nullable column", () => {
		const query = custom(T.c.name, () => true);
		const plan = createPlan({ highRowCost_: false, query_: query });

		expect(plan).toStrictEqual({
			residual_: [query],
			sort_: "next",
			target_: convertIndexToIndexTarget(idxName),
			type_: "index-scan",
		});
	});

	it("full scans custom() on a nullable column since it may match null", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: custom(T.c.nickname, () => true),
		});

		expect(plan.type_).toBe("full-scan");
	});

	it("plans isNull() as the table keys minus the index keys", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: isNull(T.c.nickname),
		});

		expect(plan.type_).toBe("diff-of-rows");
		if (plan.type_ !== "diff-of-rows")
			throw new Error("expected plan.type_ to be diff-of-rows");

		expect(plan.minuend_.type_).toBe("index-scan");
		if (plan.minuend_.type_ !== "index-scan")
			throw new Error("expected plan.minuend_.type_ to be index-scan");
		expect(plan.minuend_.target_.kind_).toBe("primary");

		expect(plan.subtrahend_.type_).toBe("index-scan");
		if (plan.subtrahend_.type_ !== "index-scan")
			throw new Error("expected plan.subtrahend_.type_ to be index-scan");
		expect(plan.subtrahend_.target_.kind_).toBe("secondary");
		if (plan.subtrahend_.target_.kind_ !== "secondary")
			throw new Error(
				"expected plan.subtrahend_.target_.kind_ to be secondary",
			);

		expect(plan.subtrahend_.target_.name_).toBe(idxNickname.name);

		expect(plan.sort_).toBe("next");
	});

	it("scans the index without residual filtering for not(isNull())", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: new IsNullCondition(T.c.nickname, true),
		});

		expect(plan).toStrictEqual({
			sort_: "next",
			target_: convertIndexToIndexTarget(idxNickname),
			type_: "index-scan",
		});
	});

	it("full scans like() on a column with no relevant index", () => {
		const plan = createPlan({
			highRowCost_: false,
			query_: new LikeCondition(T.c.plain, /x/),
		});

		expect(plan.type_).toBe("full-scan");
	});
});
