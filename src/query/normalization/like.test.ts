import { describe, expect, it } from "bun:test";
import { serial, string } from "@/column";
import { createTable } from "../../table";
import { type LikeCondition, QueryConditionMethods } from "../conditions/where";

const TestTable = createTable(
	"test",
	{
		id: serial(),
		label: string(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

const mockColumn = TestTable.columns.label;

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

		expect((liked as LikeCondition).regex_).toStrictEqual(/^lorem/);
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

		expect((iliked as LikeCondition).regex_).toStrictEqual(/^lorem/i);
	});

	it("should handle ilike with regex patterns (no change expected)", () => {
		const iliked = ilike(mockColumn, /^lorem/i) as LikeCondition;

		expect(iliked.regex_).toStrictEqual(/^lorem/i);
		expect(iliked.negated).toBeFalse();
		expect(iliked.columnLike_).toBe(mockColumn);
	});

	it("should escape regex metacharacters in the long-prefix ilike branch (>4 chars)", () => {
		// "a.b%" would otherwise produce /^a.b/i, matching "aXb" via the `.` wildcard.
		const withDot = ilike(mockColumn, "a.bcd%") as LikeCondition;

		expect(withDot.regex_).toStrictEqual(/^a\.bcd/i);
		expect(withDot.regex_.test("a.bcd123")).toBeTrue();
		expect(withDot.regex_.test("aXbcd123")).toBeFalse();

		// "[" on its own would throw SyntaxError if not escaped.
		expect(() => ilike(mockColumn, "[abcd%")).not.toThrow();
		const withBracket = ilike(mockColumn, "[abcd%") as LikeCondition;

		expect(withBracket.regex_).toStrictEqual(/^\[abcd/i);
		expect(withBracket.regex_.test("[abcd!")).toBeTrue();
		expect(withBracket.regex_.test("abcd!")).toBeFalse();
	});
});
