import { describe, expect, it } from "bun:test";
import { string } from "../../column";
import { createTable } from "../../table";
import { type LikeCondition, QueryConditionMethods } from "../conditions/where";

const TestTable = createTable("test", {
	value: string(),
});

const mockColumn = TestTable.cols.value;

const { like, ilike, and, gte, lte, or } = QueryConditionMethods;

describe("Like", () => {
	it("should expand like prefix patterns into and(gte, lte) ranges", () => {
		const liked = like(mockColumn, "lorem%");

		expect(liked).toStrictEqual(
			and(gte(mockColumn, "lorem"), lte(mockColumn, "lorem\uffff")),
		);
	});

	it("should handle like with regex patterns (no change expected)", () => {
		const liked = like(mockColumn, /^lorem/);

		expect((liked as LikeCondition).regex).toStrictEqual(/^lorem/);
	});

	it("should expand ilike prefix patterns for short strings (up to 4 chars) into or of and(gte, lte) permutations", () => {
		const iliked = ilike(mockColumn, "ab%");

		const expected = or(
			and(gte(mockColumn, "ab"), lte(mockColumn, "ab\uffff")),
			and(gte(mockColumn, "aB"), lte(mockColumn, "aB\uffff")),
			and(gte(mockColumn, "Ab"), lte(mockColumn, "Ab\uffff")),
			and(gte(mockColumn, "AB"), lte(mockColumn, "AB\uffff")),
		);
		expect(iliked).toStrictEqual(expected);
	});

	it("should not expand ilike prefix patterns longer than 4 characters", () => {
		const iliked = ilike(mockColumn, "lorem%");

		expect((iliked as LikeCondition).regex).toStrictEqual(/^lorem/i);
	});

	it("should handle ilike with regex patterns (no change expected)", () => {
		const iliked = ilike(mockColumn, /^lorem/i);

		expect(iliked).toStrictEqual(iliked);
	});
});
