import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import { DrizzlidbError } from "@/error";
import { NotCondition, QueryConditionMethods } from "@/query/conditions/where";
import { createTable } from "@/table";
import { createQueryPlan } from "./index";

const { and, eq, gt, has, isNull, or } = QueryConditionMethods;

const T = createTable(
	"pgDispatch_t",
	{
		id: number(),
		name: string(),
		nickname: string().nullable(),
		tags: array<string>(),
	},
	({ id, name, nickname, tags }, { idx, multiEntry, pk }) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxNickname").on(nickname),
		multiEntry("tagsIdx").on(tags),
	],
);

describe(createQueryPlan, () => {
	it("routes equalityish conditions to lookup planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: eq(T.c.name, "n"),
		});

		expect(plan.type_).toBe("prefix-lookup");
	});

	it("routes rangeish conditions to range planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: gt(T.c.name, "a"),
		});

		expect(plan.type_).toBe("range-query");
	});

	it("routes hasish conditions to range planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: has(T.c.tags, "x"),
		});

		expect(plan.type_).toBe("range-query");
	});

	it("routes isNull() to difference-of-rows planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: isNull(T.c.nickname),
		});

		expect(plan.type_).toBe("diff-of-rows");
	});

	it("routes and() to range planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: and(eq(T.c.name, "n")),
		});

		expect(plan.type_).toBe("range-query");
	});

	it("routes or() to union planning", () => {
		const plan = createQueryPlan({
			highRowCost_: false,
			query_: or(eq(T.c.name, "a"), gt(T.c.name, "z")),
		});

		expect(plan.type_).toBe("union-of-rows");
	});

	it("rejects un-normalized not() conditions", () => {
		expect(() =>
			createQueryPlan({
				highRowCost_: false,
				query_: new NotCondition(eq(T.c.name, "n")),
			}),
		).toThrow(DrizzlidbError);
	});
});
