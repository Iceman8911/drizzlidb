import { describe, expect, it } from "bun:test";
import type { AdapterSortableValue, AdapterValidKey } from "@/adapter/shared";
import { DrizzlidbError } from "@/error";
import { json, number, string } from "../../column";
import { createTable } from "../../table";
import {
	AndCondition,
	CustomCondition,
	EqualityCondition,
	FullyBoundedRangeCondition,
	GreaterThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	NotCondition,
	OrCondition,
	QueryConditionMethods,
} from "./where";

const TestTable = createTable(
	"test",
	{
		label: string(),
		nested: json<{ foo: string; bar: { baz: number } }>(),
		value: number(),
	},
	({ label }, { pk }) => [pk().on(label)],
);

const column = TestTable.columns.value;
const labelColumn = TestTable.columns.label;

const {
	and,
	eq,
	gt,
	gte,
	ilike,
	inArray,
	isNull,
	like,
	lt,
	lte,
	not,
	or,
	custom,
} = QueryConditionMethods;

describe("ValueComparisonCondition base behavior", () => {
	it("EqualityCondition stores columnLike by reference, value snapshot, and type", () => {
		const condition = new EqualityCondition(column, 10);

		expect(condition.type).toBe("eq");
		expect(condition.columnLike_).toBe(column);
		expect(condition.value_).toBe(10);
	});

	it("GreaterThanCondition stores inclusive flag and value", () => {
		const condition = new GreaterThanCondition(column, 5, true);

		expect(condition.type).toBe("gt");
		expect(condition.value_).toBe(5);
		expect(condition.inclusive_).toBeTrue();
	});

	it("LessThanCondition stores inclusive flag and value", () => {
		const condition = new LessThanCondition(column, 5, false);

		expect(condition.type).toBe("lt");
		expect(condition.value_).toBe(5);
		expect(condition.inclusive_).toBeFalse();
	});
});

describe("EqualityCondition", () => {
	it("constructor stores columnLike by reference across multiple value types", () => {
		for (const val of [1, 10, "lorem", "ipsum"]) {
			const condition = new EqualityCondition(column, val as AdapterValidKey);

			expect(condition.columnLike_).toBe(column);
			expect(condition.value_).toBe(val);
		}
	});

	it("eval returns true for equal values and false otherwise", () => {
		const condition = new EqualityCondition(column, 5);

		expect(condition.eval(5)).toBeTrue();
		expect(condition.eval(6)).toBeFalse();
		expect(condition.eval(4)).toBeFalse();
	});

	it("id is distinct across different values on the same column", () => {
		expect(new EqualityCondition(column, 1).id).not.toBe(
			new EqualityCondition(column, 2).id,
		);
	});

	it("id is cached across repeated reads (reference-identity)", () => {
		const condition = new EqualityCondition(column, 7);

		expect(condition.id).toBe(condition.id);
	});
});

describe("GreaterThanCondition", () => {
	describe("inclusive=false (gt)", () => {
		const condition = new GreaterThanCondition(column, 5, false);

		it("eval returns false at the boundary value", () => {
			expect(condition.eval(5)).toBeFalse();
		});

		it("eval returns true strictly above the boundary", () => {
			expect(condition.eval(6)).toBeTrue();
		});

		it("eval returns false strictly below the boundary", () => {
			expect(condition.eval(4)).toBeFalse();
		});
	});

	describe("inclusive=true (gte)", () => {
		const condition = new GreaterThanCondition(column, 5, true);

		it("eval returns true at the boundary value", () => {
			expect(condition.eval(5)).toBeTrue();
		});

		it("eval returns true strictly above the boundary", () => {
			expect(condition.eval(6)).toBeTrue();
		});
	});

	it("id encodes the inclusive flag", () => {
		expect(new GreaterThanCondition(column, 5, false).id).not.toBe(
			new GreaterThanCondition(column, 5, true).id,
		);
	});
});

describe("LessThanCondition", () => {
	describe("inclusive=false (lt)", () => {
		const condition = new LessThanCondition(column, 5, false);

		it("eval returns false at the boundary value", () => {
			expect(condition.eval(5)).toBeFalse();
		});

		it("eval returns true strictly below the boundary", () => {
			expect(condition.eval(4)).toBeTrue();
		});

		it("eval returns false strictly above the boundary", () => {
			expect(condition.eval(6)).toBeFalse();
		});
	});

	describe("inclusive=true (lte)", () => {
		const condition = new LessThanCondition(column, 5, true);

		it("eval returns true at the boundary value", () => {
			expect(condition.eval(5)).toBeTrue();
		});

		it("eval returns true strictly below the boundary", () => {
			expect(condition.eval(4)).toBeTrue();
		});
	});

	it("id encodes the inclusive flag", () => {
		expect(new LessThanCondition(column, 5, false).id).not.toBe(
			new LessThanCondition(column, 5, true).id,
		);
	});
});

describe("InArrayCondition", () => {
	const values = [1, 2, 3];

	describe("negated=false (default)", () => {
		const condition = new InArrayCondition(column, values);

		it("eval returns true when value is in the array", () => {
			expect(condition.eval(2)).toBeTrue();
		});

		it("eval returns false when value is not in the array", () => {
			expect(condition.eval(4)).toBeFalse();
		});
	});

	describe("negated=true", () => {
		const condition = new InArrayCondition(column, values, true);

		it("eval returns false when value is in the array", () => {
			expect(condition.eval(2)).toBeFalse();
		});

		it("eval returns true when value is not in the array", () => {
			expect(condition.eval(4)).toBeTrue();
		});
	});

	it("constructor stores the array by reference as value", () => {
		const condition = new InArrayCondition(column, values);

		expect(condition.value_).toBe(values);
		expect(condition.type).toBe("inArray");
	});

	it("id encodes the negated flag", () => {
		expect(new InArrayCondition(column, values, false).id).not.toBe(
			new InArrayCondition(column, values, true).id,
		);
	});

	it("factory inArray(col, [...]) returns an InArrayCondition instance", () => {
		expect(inArray(column, [1, 2, 3])).toBeInstanceOf(InArrayCondition);
	});
});

describe("LikeCondition", () => {
	const regex = /^lorem/;

	it("constructor stores regex reference and reuses source as value", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.regex_).toBe(regex);
		expect(condition.value_).toBe(regex.source);
		expect(condition.type).toBe("like");
	});

	it("eval(true) returns true when regex matches, false otherwise", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.eval("lorem ipsum")).toBeTrue();
		expect(condition.eval("dolor sit")).toBeFalse();
	});

	it("negated condition inverts eval result", () => {
		const condition = new LikeCondition(labelColumn, regex, true);

		expect(condition.eval("lorem ipsum")).toBeFalse();
		expect(condition.eval("dolor sit")).toBeTrue();
	});

	it("factory like(col, /regex/) returns a LikeCondition", () => {
		const condition = like(labelColumn, /foo/);

		expect(condition).toBeInstanceOf(LikeCondition);
	});

	it('factory like(col, "prefix%") expands to and(gte, lte)', () => {
		const result = like(labelColumn, "foo%");

		expect(result).toBeInstanceOf(AndCondition);
	});

	it("factory ilike(col, /regex/i) returns a LikeCondition", () => {
		const condition = ilike(labelColumn, /^foo/i);

		expect(condition).toBeInstanceOf(LikeCondition);
	});
});

describe("IsNullCondition", () => {
	describe("negated=false (default)", () => {
		const condition = new IsNullCondition(column);

		it("factory isNull(col) returns an IsNullCondition instance", () => {
			expect(isNull(column)).toBeInstanceOf(IsNullCondition);
		});

		it("constructor stores columnLike by reference and columnLikeId", () => {
			expect(condition.columnLike_).toBe(column);
			expect(condition.columnLikeId_).toBeDefined();
		});

		it("type is 'isNull'", () => {
			expect(condition.type).toBe("isNull");
		});

		it("eval(null) returns true, eval(5) returns false, eval('x') returns false", () => {
			expect(condition.eval(null)).toBeTrue();
			expect(condition.eval(5)).toBeFalse();
			expect(condition.eval("x")).toBeFalse();
		});
	});

	describe("negated=true", () => {
		it("constructor accepts explicit negated=true", () => {
			const condition = new IsNullCondition(column, true);

			expect(condition.negated).toBeTrue();
			expect(condition.eval(null)).toBeFalse();
			expect(condition.eval(5)).toBeTrue();
		});

		it("id encodes the negated flag", () => {
			expect(new IsNullCondition(column, false).id).not.toBe(
				new IsNullCondition(column, true).id,
			);
		});
	});
});

describe("NotCondition", () => {
	const inner = eq(column, 1);
	const condition = new NotCondition(inner);

	it("constructor stores inner condition", () => {
		expect(condition.condition_).toBe(inner);
	});

	it("type is 'not'", () => {
		expect(condition.type).toBe("not");
	});

	it("id is prefixed by type and proxies to inner condition id", () => {
		expect(condition.id).toContain(inner.id);
		expect(condition.id.startsWith("conditionType:[not]")).toBeTrue();
	});
});

describe("CustomCondition", () => {
	const callback = (value: AdapterSortableValue) => (value as number) % 2 === 0;

	it("constructor stores columnLike by reference and sets columnLikeId", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.columnLike_).toBe(column);
		expect(condition.columnLikeId_).toBeDefined();
	});

	it("type is 'custom'", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.type).toBe("custom");
	});

	it("eval delegates to the callback and returns its boolean result", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.eval(2)).toBeTrue();
		expect(condition.eval(4)).toBeTrue();
		expect(condition.eval(1)).toBeFalse();
		expect(condition.eval(3)).toBeFalse();
	});

	it("eval works with string columns and arbitrary predicates", () => {
		const condition = new CustomCondition(labelColumn, (v) =>
			(v as string).startsWith("foo"),
		);

		expect(condition.eval("foobar")).toBeTrue();
		expect(condition.eval("barfoo")).toBeFalse();
	});

	it("id is stable across repeated reads (cache identity)", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.id).toBe(condition.id);
	});

	it("id encodes the callback and is distinct across different callbacks", () => {
		const isEven = new CustomCondition(column, callback);
		const isOdd = new CustomCondition(column, (v) => (v as number) % 2 === 1);

		expect(isEven.id).not.toBe(isOdd.id);
	});

	it("id encodes the column and is distinct across different columns", () => {
		const onValue = new CustomCondition(column, callback);
		const onLabel = new CustomCondition(labelColumn, callback);

		expect(onValue.id).not.toBe(onLabel.id);
	});

	it("id starts with the 'custom' condition type discriminator", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.id.startsWith("conditionType:[custom]")).toBeTrue();
	});

	it("factory custom(col, cb) returns a CustomCondition instance", () => {
		expect(custom(column, callback)).toBeInstanceOf(CustomCondition);
	});
});

describe("FullyBoundedRangeCondition", () => {
	describe("constructor invariants", () => {
		it("throws InvalidQuery when column differs between gt and lt", () => {
			const otherColumn = TestTable.columns.label;
			const gtCond = new GreaterThanCondition(column, 1, false);
			const ltCond = new LessThanCondition(otherColumn, 10, false);

			expect(() => new FullyBoundedRangeCondition(gtCond, ltCond)).toThrow(
				DrizzlidbError,
			);
		});

		it("throws InvalidQuery when gt value is greater than lt value", () => {
			const gtCond = new GreaterThanCondition(column, 20, false);
			const ltCond = new LessThanCondition(column, 5, false);

			expect(() => new FullyBoundedRangeCondition(gtCond, ltCond)).toThrow(
				DrizzlidbError,
			);
		});

		it("does not throw when values are equal (zero-width collapsed range)", () => {
			const gtCond = new GreaterThanCondition(column, 5, true);
			const ltCond = new LessThanCondition(column, 5, true);

			expect(
				() => new FullyBoundedRangeCondition(gtCond, ltCond),
			).not.toThrow();
		});
	});

	describe("constructor surface", () => {
		const gtCond = new GreaterThanCondition(column, 5, true);
		const ltCond = new LessThanCondition(column, 10, false);
		const condition = new FullyBoundedRangeCondition(gtCond, ltCond);

		it("sets columnLike, columnLikeId", () => {
			expect(condition.columnLike_).toBe(column);
			expect(condition.columnLikeId_).toBeDefined();
		});

		it("stores min and max referencing the original gt/lt conditions", () => {
			expect(condition.min_).toBe(gtCond);
			expect(condition.max_).toBe(ltCond);
		});

		it("type is 'range'", () => {
			expect(condition.type).toBe("range");
		});
	});

	describe("eval semantics", () => {
		it("returns true inside the inclusive min boundary and below the exclusive max", () => {
			const condition = new FullyBoundedRangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 10, false),
			);

			expect(condition.eval(5)).toBeTrue(); // inclusive min
			expect(condition.eval(7)).toBeTrue(); // strictly inside
			expect(condition.eval(10)).toBeFalse(); // exclusive max
			expect(condition.eval(4)).toBeFalse(); // below min
		});

		it("returns false outside [inclusive_min, inclusive_max] bounds", () => {
			const condition = new FullyBoundedRangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 10, true),
			);

			expect(condition.eval(4)).toBeFalse();
			expect(condition.eval(11)).toBeFalse();
		});
	});

	describe("asBoundedAnd", () => {
		it("returns an AndCondition with 2 children sharing the range boundaries", () => {
			const gtCond = new GreaterThanCondition(column, 5, true);
			const ltCond = new LessThanCondition(column, 10, false);
			const condition = new FullyBoundedRangeCondition(gtCond, ltCond);

			const asAnd = condition.asBoundedAnd;

			expect(asAnd).toBeInstanceOf(AndCondition);
			expect(asAnd.conditions_.size).toBe(2);

			const children = [...asAnd.conditions_.values()];
			expect(
				children.some((c) => c instanceof GreaterThanCondition),
			).toBeTrue();
			expect(children.some((c) => c instanceof LessThanCondition)).toBeTrue();
		});

		it("preserves inclusive flags of min and max in the reconstructed conditions", () => {
			const condition = new FullyBoundedRangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 10, false),
			);

			const asAnd = condition.asBoundedAnd;
			const gtChild = [...asAnd.conditions_.values()].find(
				(c) => c instanceof GreaterThanCondition,
			) as GreaterThanCondition;
			const ltChild = [...asAnd.conditions_.values()].find(
				(c) => c instanceof LessThanCondition,
			) as LessThanCondition;

			expect(gtChild.inclusive_).toBeTrue();
			expect(ltChild.inclusive_).toBeFalse();
		});
	});
});

describe("LogicalComparisonCondition routing (AndCondition / OrCondition)", () => {
	it("constructor routes value conditions (eq, gt, lt, range, like, inArray, isNull) into valueConditions maps", () => {
		const condition = and(
			eq(column, 1),
			gt(column, 0),
			lt(column, 10),
			inArray(column, [1, 2]),
			isNull(column),
			like(labelColumn, /test/),
		);

		expect(condition.valueConditions_.eq.size).toBe(1);
		expect(condition.valueConditions_.gt.size).toBe(1);
		expect(condition.valueConditions_.lt.size).toBe(1);
		expect(condition.valueConditions_.inArray.size).toBe(1);
		expect(condition.valueConditions_.isNull.size).toBe(1);
		expect(condition.valueConditions_.like.size).toBe(1);
	});

	it("constructor routes custom value conditions into the valueConditions.custom map", () => {
		const condition = and(custom(column, (v) => v > 0));

		expect(condition.valueConditions_.custom.size).toBe(1);
	});

	it("constructor routes non-value conditions (and, or, not) into nonValueConditions maps", () => {
		const condition = and(
			and(eq(column, 1)),
			or(eq(column, 1)),
			not(eq(column, 1)),
		);

		expect(condition.nonValueConditions_.and.size).toBe(1);
		expect(condition.nonValueConditions_.or.size).toBe(1);
		expect(condition.nonValueConditions_.not.size).toBe(1);
	});

	it("deduplicates identical conditions via conditions.set(id, condition)", () => {
		const condition = and(eq(column, 1), eq(column, 1), eq(column, 1));

		expect(condition.conditions_.size).toBe(1);
	});

	it("preserves distinct conditions on different columns", () => {
		const condition = and(eq(column, 1), eq(labelColumn, "a"));

		expect(condition.conditions_.size).toBe(2);
	});

	it("id cache is stable across repeated reads", () => {
		const condition = and(eq(column, 1), eq(labelColumn, "a"));

		expect(condition.id).toBe(condition.id);
	});

	it("and() factory returns an AndCondition instance", () => {
		expect(and(eq(column, 1))).toBeInstanceOf(AndCondition);
	});

	it("or() factory returns an OrCondition instance", () => {
		expect(or(eq(column, 1))).toBeInstanceOf(OrCondition);
	});

	it("not() factory returns a NotCondition instance", () => {
		expect(not(eq(column, 1))).toBeInstanceOf(NotCondition);
	});
});

describe("Factory helpers: QueryConditionMethods", () => {
	it("eq returns an EqualityCondition", () => {
		expect(eq(column, 10)).toBeInstanceOf(EqualityCondition);
	});

	it("gt returns a GreaterThanCondition (inclusive=false)", () => {
		const condition = gt(column, 5);

		expect(condition).toBeInstanceOf(GreaterThanCondition);
		expect(condition.inclusive_).toBeFalse();
	});

	it("gte returns a GreaterThanCondition (inclusive=true)", () => {
		const condition = gte(column, 5);

		expect(condition).toBeInstanceOf(GreaterThanCondition);
		expect(condition.inclusive_).toBeTrue();
	});

	it("lt returns a LessThanCondition (inclusive=false)", () => {
		const condition = lt(column, 5);

		expect(condition).toBeInstanceOf(LessThanCondition);
		expect(condition.inclusive_).toBeFalse();
	});

	it("lte returns a LessThanCondition (inclusive=true)", () => {
		const condition = lte(column, 5);

		expect(condition).toBeInstanceOf(LessThanCondition);
		expect(condition.inclusive_).toBeTrue();
	});

	it("inArray returns an InArrayCondition", () => {
		expect(inArray(column, [1, 2, 3])).toBeInstanceOf(InArrayCondition);
	});

	it("isNull returns an IsNullCondition", () => {
		expect(isNull(column)).toBeInstanceOf(IsNullCondition);
	});

	it("not returns a NotCondition", () => {
		expect(not(eq(column, 1))).toBeInstanceOf(NotCondition);
	});

	it("custom returns a CustomCondition", () => {
		expect(custom(column, (v) => v === 1)).toBeInstanceOf(CustomCondition);
	});

	describe("like", () => {
		it("with RegExp returns a LikeCondition", () => {
			expect(like(labelColumn, /foo/)).toBeInstanceOf(LikeCondition);
		});

		it("with prefix string returns an AndCondition", () => {
			expect(like(labelColumn, "foo%")).toBeInstanceOf(AndCondition);
		});
	});

	describe("ilike", () => {
		it("with RegExp returns a LikeCondition", () => {
			expect(ilike(labelColumn, /foo/i)).toBeInstanceOf(LikeCondition);
		});

		it("with short prefix string returns an OrCondition", () => {
			expect(ilike(labelColumn, "ab%")).toBeInstanceOf(OrCondition);
		});

		it("with long prefix string returns a LikeCondition", () => {
			expect(ilike(labelColumn, "abcde%")).toBeInstanceOf(LikeCondition);
		});
	});
});

describe("path-augmented columns", () => {
	it("getIdFromColumnLike handles the path-augmented branch", () => {
		const pathColumn = TestTable.columns.nested.keyPath("bar.baz");
		expect(pathColumn.keyPath).toBe("bar.baz");

		const condition = new EqualityCondition(pathColumn, "deep");

		// The id should embed the path, distinct from the bare column id.
		expect(condition.id).toContain("path:");
		expect(condition.id).not.toBe(
			new EqualityCondition(TestTable.columns.nested, "deep").id,
		);
		expect(condition.eval("deep")).toBeTrue();
		expect(condition.eval("shallow")).toBeFalse();
	});
});
