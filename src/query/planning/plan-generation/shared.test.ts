import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import { createTable } from "@/table";
import {
	convertIndexToIndexTarget,
	getSubPlanIndexSortOrder,
	isUniqueIndexTarget,
} from "./shared";

const { asc } = QueryOrderMethods;

const T = createTable(
	"pgShared_t",
	{
		email: string(),
		id: number(),
		name: string(),
		tags: array<string>(),
	},
	({ id, name, email, tags }, { idx, multiEntry, pk, uniq }) => [
		pk().on(id),
		idx("idxName").on(name),
		uniq("uniqEmail").on(email),
		multiEntry("tagsIdx").on(tags),
	],
);

const idxName = T.skMap.get("idxName");
const uniqEmail = T.skMap.get("uniqEmail");
const tagsIdx = T.skMap.get("tagsIdx");
const pkId = T.pk;

describe(convertIndexToIndexTarget, () => {
	it("maps a primary key index to a primary target", () => {
		const target = convertIndexToIndexTarget(pkId);

		expect(target.kind_).toBe("primary");
		expect(target.keyPath_).toEqual(["id"]);
	});

	it("maps a secondary index to a named secondary target", () => {
		const target = convertIndexToIndexTarget(idxName);

		expect(target.kind_).toBe("secondary");
		if (target.kind_ !== "secondary")
			throw new Error("expected target.kind_ to be secondary");

		expect(target.keyPath_).toEqual(["name"]);
		expect(target.name_).toBe(idxName.name);
		expect(target.unique_).toBeUndefined();
		expect(target.multiEntry_).toBeUndefined();
	});

	it("maps a unique index to a secondary target flagged as unique", () => {
		const target = convertIndexToIndexTarget(uniqEmail);

		expect(target.kind_).toBe("secondary");
		if (target.kind_ !== "secondary")
			throw new Error("expected target.kind_ to be secondary");

		expect(target.keyPath_).toEqual(["email"]);
		expect(target.name_).toBe(uniqEmail.name);
		expect(target.unique_).toBe(true);
		expect(target.multiEntry_).toBeUndefined();
	});

	it("maps a multiEntry index to a secondary target flagged as multiEntry", () => {
		const target = convertIndexToIndexTarget(tagsIdx);

		expect(target.kind_).toBe("secondary");
		if (target.kind_ !== "secondary")
			throw new Error("expected target.kind_ to be secondary");

		expect(target.keyPath_).toEqual(["tags"]);
		expect(target.name_).toBe(tagsIdx.name);
		expect(target.multiEntry_).toBe(true);
	});
});

describe(isUniqueIndexTarget, () => {
	it("is true for primary and unique secondary targets", () => {
		expect(isUniqueIndexTarget(convertIndexToIndexTarget(pkId))).toBe(true);
		expect(isUniqueIndexTarget(convertIndexToIndexTarget(uniqEmail))).toBe(
			true,
		);
	});

	it("is false for non-unique secondary targets", () => {
		expect(isUniqueIndexTarget(convertIndexToIndexTarget(idxName))).toBe(false);
	});
});

describe(getSubPlanIndexSortOrder, () => {
	it("passes delegated directions through to sub-plans", () => {
		expect(getSubPlanIndexSortOrder("next")).toBe("next");
		expect(getSubPlanIndexSortOrder("prev")).toBe("prev");
	});

	it("falls back to 'next' when the parent sorts in-memory", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		expect(getSubPlanIndexSortOrder(orderBy)).toBe("next");
	});
});
