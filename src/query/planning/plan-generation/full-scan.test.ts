import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import { QueryConditionMethods } from "@/query/conditions/where";
import { createTable } from "@/table";
import { getSortingCriteriaFromIndex } from "../sorting";
import { createFullScanPlan } from "./full-scan";

const { asc, desc } = QueryOrderMethods;
const { eq } = QueryConditionMethods;

const T = createTable(
	"pgFull_t",
	{ id: number(), name: string() },
	({ id, name }, { idx, pk }) => [pk().on(id), idx("idxName").on(name)],
);

describe(createFullScanPlan, () => {
	it("defaults to a 'next' full scan when no orderBy is provided", () => {
		const plan = createFullScanPlan({
			highRowCost_: false,
			query_: eq(T.c.id, 1),
		});

		expect(plan.type_).toBe("full-scan");
		expect(plan.sort_).toBe("next");
	});

	it("delegates the orderBy to the primary key's sorting criteria", () => {
		const ascOrderBy: AtLeastOneOrderByCondition = [asc(T.c.id)];
		const descOrderBy: AtLeastOneOrderByCondition = [desc(T.c.id)];

		expect(
			createFullScanPlan({
				highRowCost_: false,
				orderBy_: ascOrderBy,
				query_: eq(T.c.id, 1),
			}).sort_,
		).toBe(getSortingCriteriaFromIndex(ascOrderBy, T.pk));

		expect(
			createFullScanPlan({
				highRowCost_: false,
				orderBy_: descOrderBy,
				query_: eq(T.c.id, 1),
			}).sort_,
		).toBe(getSortingCriteriaFromIndex(descOrderBy, T.pk));
	});

	it("keeps sorting in-memory when orderBy is not on the primary key", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		const plan = createFullScanPlan({
			highRowCost_: false,
			orderBy_: orderBy,
			query_: eq(T.c.id, 1),
		});

		expect(plan.sort_).toEqual(orderBy);
	});
});
