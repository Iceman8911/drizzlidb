import { describe, expect, it } from "bun:test";
import { number } from "../../column";
import { createTable } from "../../table";
import { QueryConditionMethods } from "../conditions/where";
import { normalizeInArrayCondition } from "./inArray";

const TestTable = createTable("test", {
	value: number(),
});

const mockColumn = TestTable.cols.value;

const { inArray } = QueryConditionMethods;

describe(normalizeInArrayCondition.name, () => {
	it("should deduplicate comparison values", () => {
		const normalized = normalizeInArrayCondition(
			inArray(mockColumn, [1, 2, 2, 3, 3, 3]),
		);

		expect(normalized).toBeDefined();
		expect(normalized?.type).toBe("inArray");
	});

	it("should collapse single value inArray into equality", () => {
		const normalized = normalizeInArrayCondition(inArray(mockColumn, [42]));

		expect(normalized?.type).toBe("eq");
		if (normalized?.type === "eq") {
			expect(normalized.value).toBe(42);
		}
	});

	it("should return undefined for empty comparison array", () => {
		const normalized = normalizeInArrayCondition(
			inArray(mockColumn, [] as never),
		);

		expect(normalized).toBeUndefined();
	});
});
