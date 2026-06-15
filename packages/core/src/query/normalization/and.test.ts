import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import {
	FullyBoundedRangeCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeInArrayCondition } from "./inArray";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

const { and, eq, gt, gte, lt, lte, inArray } = QueryConditionMethods;

describe(normalizeAndCondition.name, () => {
	it("should normalize an `and` condition with single element", () => {
		const normalized = normalizeAndCondition(and(eq(mockColumn, 10)));
		expect(normalized).toStrictEqual(eq(mockColumn, 10));
	});

	it("should normalize and collapse overlapping ranges", () => {
		const normalized = normalizeAndCondition(
			and(gt(mockColumn, 5), gte(mockColumn, 10)),
		);
		expect(normalized).toBeDefined();
	});

	it("should combine gt and lt into a range condition", () => {
		const normalized = normalizeAndCondition(
			and(gt(mockColumn, 5), lt(mockColumn, 20)),
		);
		expect(normalized).toStrictEqual(
			new FullyBoundedRangeCondition(gt(mockColumn, 5), lt(mockColumn, 20)),
		);
	});

	it("should return undefined when no conditions remain", () => {
		const normalized = normalizeAndCondition(and());
		expect(normalized).toBeUndefined();
	});

	it("should flatten nested and conditions", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 5), and(gte(mockColumn, 2), and(lt(mockColumn, 10)))),
		);

		expect(normalized).toStrictEqual(
			normalizeAndCondition(
				and(eq(mockColumn, 5), gte(mockColumn, 2), lt(mockColumn, 10)),
			),
		);
	});

	it("should deduplicate identical conditions", () => {
		const normalized = normalizeAndCondition(
			and(
				eq(mockColumn, 2),
				lt(mockColumn, 4),
				eq(mockColumn, 2),
				eq(mockColumn, 2),
			),
		);
		expect(normalized).toStrictEqual(
			normalizeAndCondition(and(eq(mockColumn, 2), lt(mockColumn, 4))),
		);
	});

	it("should collapse overlapping gt/gte ranges, preferring gte", () => {
		const normalized = normalizeAndCondition(
			and(
				gt(mockColumn, 10),
				gte(mockColumn, 1),
				gt(mockColumn, 20),
				gte(mockColumn, 19),
			),
		);
		expect(normalized).toStrictEqual(gt(mockColumn, 20));
	});

	it("should collapse overlapping lt/lte ranges, preferring lte", () => {
		const normalized = normalizeAndCondition(
			and(
				lt(mockColumn, 10),
				lte(mockColumn, 1),
				lt(mockColumn, 20),
				lte(mockColumn, 19),
			),
		);
		expect(normalized).toStrictEqual(lte(mockColumn, 1));
	});

	it("should keep eq if it satisfies range conditions", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 10), gt(mockColumn, 5), lte(mockColumn, 10)),
		);
		expect(normalized).toStrictEqual(eq(mockColumn, 10));
	});

	it("should keep eq if its value is in inArray condition", () => {
		const normalized = normalizeAndCondition(
			and(eq(mockColumn, 3), inArray(mockColumn, [1, 2, 3, 4])),
		);

		expect(normalized).toStrictEqual(eq(mockColumn, 3));
	});

	it("should intersect multiple inArray conditions on the same column", () => {
		const normalized = normalizeAndCondition(
			and(
				inArray(mockColumn, [1, 2, 3]),
				inArray(mockColumn, [2, 3, 4]),
				inArray(mockColumn, [3, 6, 7]),
			),
		);

		expect(normalized).toStrictEqual(
			normalizeInArrayCondition(inArray(mockColumn, [3])),
		);
	});

	it("should trim inArray values based on range conditions", () => {
		const normalized = normalizeAndCondition(
			and(
				inArray(mockColumn, [1, 2, 3, 4, 5]),
				gt(mockColumn, 3),
				lt(mockColumn, 5),
			),
		);

		expect(normalized).toStrictEqual(
			normalizeInArrayCondition(inArray(mockColumn, [4])),
		);
	});
});
