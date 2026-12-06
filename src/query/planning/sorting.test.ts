import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import { createTable } from "@/table";
import {
	canSortingCriteriaBeDelegatedToIndexOrdering,
	getSortingCriteriaFromIndex,
} from "./sorting";

const { asc, custom, desc } = QueryOrderMethods;

const T = createTable(
	"sort_t",
	{
		city: string(),
		id: number(),
		name: string(),
		tags: array<string>(),
	},
	({ id, name, city, tags }, { idx, multiEntry, pk }) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxNameCity").on(name, city),
		multiEntry("tagsIdx").on(tags),
	],
);

const idxName = T.skMap.get("idxName");
const idxNameCity = T.skMap.get("idxNameCity");
const tagsIdx = T.skMap.get("tagsIdx");

describe(getSortingCriteriaFromIndex, () => {
	it('returns "next" when no orderBy is provided', () => {
		expect(getSortingCriteriaFromIndex(undefined, idxName)).toBe("next");
	});

	it("keeps sorting in-memory for multi-range unions", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		expect(getSortingCriteriaFromIndex(orderBy, idxName, 2)).toEqual(orderBy);
		expect(getSortingCriteriaFromIndex(orderBy, idxName, 5)).toEqual(orderBy);
	});

	it("delegates single-range sorting normally (rangeCount 0 or 1)", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		expect(getSortingCriteriaFromIndex(orderBy, idxName, 1)).toBe("next");
		expect(getSortingCriteriaFromIndex(orderBy, idxName, 0)).toBe("next");
	});

	it("keeps sorting in-memory for multiEntry indexes regardless of direction", () => {
		const ascOrder: AtLeastOneOrderByCondition = [asc(T.c.tags)];
		const descOrder: AtLeastOneOrderByCondition = [desc(T.c.tags)];
		expect(getSortingCriteriaFromIndex(ascOrder, tagsIdx)).toEqual(ascOrder);
		expect(getSortingCriteriaFromIndex(descOrder, tagsIdx)).toEqual(descOrder);
	});

	it("keeps sorting in-memory when orderBy exceeds index width", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T.c.name),
			asc(T.c.city),
			asc(T.c.id),
		];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toEqual(orderBy);
	});

	it('delegates to "next" for matching leftmost asc columns', () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toBe("next");
	});

	it('delegates to "prev" for matching leftmost desc columns', () => {
		const orderBy: AtLeastOneOrderByCondition = [desc(T.c.name)];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toBe("prev");
	});

	it("delegates multi-column orderBy when all columns match left-to-right with the same direction", () => {
		const ascOrder: AtLeastOneOrderByCondition = [asc(T.c.name), asc(T.c.city)];
		expect(getSortingCriteriaFromIndex(ascOrder, idxNameCity)).toBe("next");

		const descOrder: AtLeastOneOrderByCondition = [
			desc(T.c.name),
			desc(T.c.city),
		];
		expect(getSortingCriteriaFromIndex(descOrder, idxNameCity)).toBe("prev");
	});

	it("keeps sorting in-memory when orderBy columns don't match the index left-to-right", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.city)];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toEqual(orderBy);
	});

	it("keeps sorting in-memory when directions are mixed", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name), desc(T.c.city)];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toEqual(orderBy);
	});

	it("keeps sorting in-memory for custom comparators even when the column matches the index", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			custom(T.c.name, (a, b) => a.localeCompare(b)),
		];
		expect(getSortingCriteriaFromIndex(orderBy, idxName)).toEqual(orderBy);
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toEqual(orderBy);
	});

	it("keeps sorting in-memory when custom is mixed with standard directions", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T.c.name),
			custom(T.c.city, (a, b) => a.localeCompare(b)),
		];
		expect(getSortingCriteriaFromIndex(orderBy, idxNameCity)).toEqual(orderBy);
	});
});

describe(canSortingCriteriaBeDelegatedToIndexOrdering, () => {
	it("returns true for direction strings", () => {
		expect(canSortingCriteriaBeDelegatedToIndexOrdering("next")).toBe(true);
		expect(canSortingCriteriaBeDelegatedToIndexOrdering("prev")).toBe(true);
	});

	it("returns false for orderBy arrays", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(T.c.name)];
		expect(canSortingCriteriaBeDelegatedToIndexOrdering(orderBy)).toBe(false);
	});
});
