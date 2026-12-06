import { describe, expect, it } from "bun:test";
import {
	type AdapterSortableValue,
	type AdapterValidKey,
	isValidAdapterKey,
} from "@/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { bigint, boolean, json, number, string } from "../../column";
import { createTable } from "../../table";
import { normalizeNotCondition } from "../normalization/not";
import {
	AndCondition,
	CustomCondition,
	EqualityCondition,
	GreaterThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	NotCondition,
	OrCondition,
	QueryConditionMethods,
	RangeCondition,
} from "./where";

const TestTable = createTable(
	"test",
	{
		flag: boolean({ indexable: true }),
		label: string(),
		nested: json<{ foo: string; bar: { baz: number } }>(),
		nickname: string().nullable(),
		seed: bigint({ indexable: true }),
		value: number(),
	},
	({ label }, { pk }) => [pk().on(label)],
);

const column = TestTable.columns.value;
const flagColumn = TestTable.columns.flag;
const labelColumn = TestTable.columns.label;
const nicknameColumn = TestTable.columns.nickname;
const nestedColumn = TestTable.columns.nested;
const seedColumn = TestTable.columns.seed;

const {
	and,
	custom,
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
} = QueryConditionMethods;

const expectInvalidQueryThrow = (fn: () => unknown) =>
	expectToThrowDrizzlidbError(fn, DrizzlidbErrorCodeEnum.InvalidQuery);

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

	it("produces a valid adapter key from it's stored value", () => {
		expect(
			isValidAdapterKey(new EqualityCondition(flagColumn, false).queryKey_),
		).toBeTrue();
		expect(
			isValidAdapterKey(
				new GreaterThanCondition(seedColumn, 2121n, true).queryKey_,
			),
		).toBeTrue();
		expect(
			isValidAdapterKey(new LessThanCondition(column, 332, false).queryKey_),
		).toBeTrue();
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

	describe("evalRow", () => {
		// Row shape matches the table: { label, nested: { foo, bar: { baz } }, nickname, value }

		it("returns true when the cell matches, false otherwise", () => {
			const condition = new EqualityCondition(column, 5);

			expect(condition.evalRow({ value: 5 })).toBeTrue();
			expect(condition.evalRow({ value: 6 })).toBeFalse();
			expect(condition.evalRow({ value: 4 })).toBeFalse();
		});

		it("returns false for non-sortable cell values (null/undefined)", () => {
			const condition = new EqualityCondition(column, 5);

			expect(condition.evalRow({ value: null })).toBeFalse();
			expect(condition.evalRow({ value: undefined })).toBeFalse();
		});

		it("works with path-augmented columns", () => {
			const pathColumn = TestTable.columns.nested.keyPath("bar.baz");
			const condition = new EqualityCondition(pathColumn, 42);

			expect(
				condition.evalRow({ nested: { bar: { baz: 42 }, foo: "x" } }),
			).toBeTrue();
			expect(
				condition.evalRow({ nested: { bar: { baz: 99 }, foo: "x" } }),
			).toBeFalse();
		});

		it("ignores extra keys in the row object", () => {
			const cond = eq(column, 5);

			expect(
				cond.evalRow({ another: [1, 2, 3], extra: "garbage", value: 5 }),
			).toBeTrue();
		});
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

	describe("evalRow", () => {
		it("respects the inclusive flag", () => {
			const gtCond = new GreaterThanCondition(column, 5, false);
			const gteCond = new GreaterThanCondition(column, 5, true);

			expect(gtCond.evalRow({ value: 5 })).toBeFalse();
			expect(gtCond.evalRow({ value: 6 })).toBeTrue();
			expect(gteCond.evalRow({ value: 5 })).toBeTrue();
			expect(gteCond.evalRow({ value: 4 })).toBeFalse();
		});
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

	describe("evalRow", () => {
		it("respects the inclusive flag", () => {
			const ltCond = new LessThanCondition(column, 5, false);
			const lteCond = new LessThanCondition(column, 5, true);

			expect(ltCond.evalRow({ value: 5 })).toBeFalse();
			expect(ltCond.evalRow({ value: 4 })).toBeTrue();
			expect(lteCond.evalRow({ value: 5 })).toBeTrue();
			expect(lteCond.evalRow({ value: 6 })).toBeFalse();
		});
	});
});

describe("InArrayCondition", () => {
	const values = [1, 2, 3] as const;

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

	it("constructor rejects an empty value list, since it matches nothing when positive and everything when negated", () => {
		expect(
			// @ts-expect-error -- deliberately invalid since AtLeastOne forbids the empty array
			() => new InArrayCondition(column, []),
		).toThrow();
	});

	it("id encodes the negated flag", () => {
		expect(new InArrayCondition(column, values, false).id).not.toBe(
			new InArrayCondition(column, values, true).id,
		);
	});

	describe("evalRow", () => {
		it("checks membership in the cell value", () => {
			const cond = new InArrayCondition(column, [1, 2, 3]);

			expect(cond.evalRow({ value: 2 })).toBeTrue();
			expect(cond.evalRow({ value: 4 })).toBeFalse();
		});

		it("respects the negated flag", () => {
			const negated = new InArrayCondition(column, [1, 2, 3], true);

			expect(negated.evalRow({ value: 2 })).toBeFalse();
			expect(negated.evalRow({ value: 4 })).toBeTrue();
		});
	});
});

describe("LikeCondition", () => {
	const regex = /^lorem/;

	it("constructor stores regex by reference", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.regex_).toBe(regex);
		expect(condition.type).toBe("like");
	});

	it("value is the wrapped regex id (contains source and flags)", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.value_).toContain(regex.source);
		expect(condition.value_).toContain("regex:[source:");
	});

	it("eval returns true when regex matches, false otherwise", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.eval("lorem ipsum")).toBeTrue();
		expect(condition.eval("dolor sit")).toBeFalse();
	});

	it("negated condition inverts eval result", () => {
		const nonNegated = new LikeCondition(labelColumn, regex);
		const negated = new LikeCondition(labelColumn, regex, true);

		expect(nonNegated.eval("lorem ipsum")).toBeTrue();
		expect(negated.eval("lorem ipsum")).toBeFalse();
		expect(nonNegated.eval("dolor sit")).toBeFalse();
		expect(negated.eval("dolor sit")).toBeTrue();
	});

	it("eval returns false for non-string values", () => {
		const condition = new LikeCondition(labelColumn, regex);

		expect(condition.eval(5 as AdapterSortableValue)).toBeFalse();
		expect(condition.eval(null as unknown as AdapterSortableValue)).toBeFalse();
	});

	it("negated eval returns true for non-string values (non-matches flip under negation)", () => {
		const condition = new LikeCondition(labelColumn, regex, true);

		expect(condition.eval(5 as AdapterSortableValue)).toBeTrue();
		expect(condition.eval(null as unknown as AdapterSortableValue)).toBeTrue();
	});

	it("throws for global or sticky (stateful) regexes", () => {
		const expectStatefulThrow = (regex: RegExp) => {
			const err = expectToThrowDrizzlidbError(
				() => new LikeCondition(labelColumn, regex),
				DrizzlidbErrorCodeEnum.InvalidQuery,
			);

			expect(err.message).toContain("Stateful");
		};

		expectStatefulThrow(/^a/g);
		expectStatefulThrow(/^a/y);
		expectStatefulThrow(/^a/gi);
	});

	it("id is distinct across regexes with identical sources but different flags", () => {
		const caseSensitive = new LikeCondition(labelColumn, /^a/);
		const caseInsensitive = new LikeCondition(labelColumn, /^a/i);

		expect(caseSensitive.id).not.toBe(caseInsensitive.id);
	});

	it("id is distinct across different regex sources", () => {
		expect(new LikeCondition(labelColumn, /^a/).id).not.toBe(
			new LikeCondition(labelColumn, /^b/).id,
		);
	});

	it("id encodes the negated flag", () => {
		expect(new LikeCondition(labelColumn, regex, false).id).not.toBe(
			new LikeCondition(labelColumn, regex, true).id,
		);
	});

	describe("evalRow", () => {
		it("matches the regex against the cell value", () => {
			const cond = new LikeCondition(labelColumn, /^foo/);

			expect(cond.evalRow({ label: "foobar" })).toBeTrue();
			expect(cond.evalRow({ label: "barfoo" })).toBeFalse();
		});

		it("handles negation", () => {
			const negated = new LikeCondition(labelColumn, /^foo/, true);

			expect(negated.evalRow({ label: "foobar" })).toBeFalse();
			expect(negated.evalRow({ label: "barfoo" })).toBeTrue();
		});
	});
});

describe("IsNullCondition", () => {
	const condition = new IsNullCondition(column);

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

	it("negated=true inverts eval results", () => {
		const negated = new IsNullCondition(column, true);

		expect(negated.negated).toBeTrue();
		expect(negated.eval(null)).toBeFalse();
		expect(negated.eval(5)).toBeTrue();
	});

	it("id encodes the negated flag", () => {
		expect(new IsNullCondition(column, false).id).not.toBe(
			new IsNullCondition(column, true).id,
		);
	});

	describe("evalRow", () => {
		it("returns true for null cell values, false otherwise", () => {
			const cond = new IsNullCondition(nicknameColumn);

			expect(cond.evalRow({ nickname: null })).toBeTrue();
			expect(cond.evalRow({ nickname: "x" })).toBeFalse();
		});

		it("handles negation", () => {
			const negated = new IsNullCondition(nicknameColumn, true);

			expect(negated.evalRow({ nickname: null })).toBeFalse();
			expect(negated.evalRow({ nickname: "x" })).toBeTrue();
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

	describe("evalRow", () => {
		it("negates the inner condition's row evaluation", () => {
			const cond = not(eq(column, 5));

			expect(cond.evalRow({ value: 5 })).toBeFalse();
			expect(cond.evalRow({ value: 6 })).toBeTrue();
		});
	});
});

describe("CustomCondition", () => {
	const callback = (value: unknown) => (value as number) % 2 === 0;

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

	describe("negation", () => {
		const isEven = new CustomCondition(column, callback);

		it("negated defaults to false", () => {
			expect(isEven.negated).toBeFalse();
		});

		it("negated=true inverts the eval result", () => {
			const notEven = new CustomCondition(column, callback, true);

			expect(notEven.negated).toBeTrue();
			expect(notEven.eval(2)).toBeFalse();
			expect(notEven.eval(4)).toBeFalse();
			expect(notEven.eval(1)).toBeTrue();
			expect(notEven.eval(3)).toBeTrue();
		});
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

	it("id is distinct across different callbacks", () => {
		const isEven = new CustomCondition(column, callback);
		const isOdd = new CustomCondition(column, (v) => (v as number) % 2 === 1);

		expect(isEven.id).not.toBe(isOdd.id);
	});

	it("id is distinct across different columns with the same callback", () => {
		const onValue = new CustomCondition(column, callback);
		const onLabel = new CustomCondition(labelColumn, callback);

		expect(onValue.id).not.toBe(onLabel.id);
	});

	it("id is distinct for same-source closures capturing different values", () => {
		const makeGt = (n: number) => (v: unknown) => (v as number) > n;

		const gt1 = new CustomCondition(column, makeGt(1));
		const gt2 = new CustomCondition(column, makeGt(2));

		expect(gt1.id).not.toBe(gt2.id);
	});

	it("id is distinct per instance even for identical callbacks", () => {
		const first = new CustomCondition(column, callback);
		const second = new CustomCondition(column, callback);

		expect(first.id).not.toBe(second.id);
	});

	it("logical conditions keep both conditions for identical callbacks", () => {
		const condition = and(
			new CustomCondition(column, callback),
			new CustomCondition(column, callback),
		);

		expect(condition.conditions_.size).toBe(2);
	});

	it("id starts with the 'custom' condition type discriminator", () => {
		const condition = new CustomCondition(column, callback);

		expect(condition.id.startsWith("conditionType:[custom]")).toBeTrue();
	});

	describe("evalRow", () => {
		it("delegates to the callback", () => {
			const cond = new CustomCondition(column, (v) => (v as number) % 2 === 0);

			expect(cond.evalRow({ value: 2 })).toBeTrue();
			expect(cond.evalRow({ value: 3 })).toBeFalse();
		});

		it("handles negation", () => {
			const negated = new CustomCondition(
				column,
				(v) => (v as number) % 2 === 0,
				true,
			);

			expect(negated.evalRow({ value: 2 })).toBeFalse();
			expect(negated.evalRow({ value: 3 })).toBeTrue();
		});
	});
});

describe("FullyBoundedRangeCondition", () => {
	describe("constructor invariants", () => {
		it("throws InvalidQuery when column differs between gt and lt", () => {
			const gtCond = new GreaterThanCondition(column, 1, false);
			const ltCond = new LessThanCondition(labelColumn, 10, false);

			const err = expectInvalidQueryThrow(
				() => new RangeCondition(gtCond, ltCond),
			);

			expect(err.message).toContain("same columns");
		});

		it("throws InvalidQuery when gt value is greater than lt value", () => {
			const gtCond = new GreaterThanCondition(column, 20, false);
			const ltCond = new LessThanCondition(column, 5, false);

			const err = expectInvalidQueryThrow(
				() => new RangeCondition(gtCond, ltCond),
			);

			expect(err.message).toContain("less than");
		});

		it("does not throw when values are equal (zero-width collapsed range)", () => {
			const gtCond = new GreaterThanCondition(column, 5, true);
			const ltCond = new LessThanCondition(column, 5, true);

			expect(() => new RangeCondition(gtCond, ltCond)).not.toThrow();
		});
	});

	describe("constructor surface", () => {
		const gtCond = new GreaterThanCondition(column, 5, true);
		const ltCond = new LessThanCondition(column, 10, false);
		const condition = new RangeCondition(gtCond, ltCond);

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
			const condition = new RangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 10, false),
			);

			expect(condition.eval(5)).toBeTrue(); // inclusive min
			expect(condition.eval(7)).toBeTrue(); // strictly inside
			expect(condition.eval(10)).toBeFalse(); // exclusive max
			expect(condition.eval(4)).toBeFalse(); // below min
		});

		it("returns false outside [inclusive_min, inclusive_max] bounds", () => {
			const condition = new RangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 10, true),
			);

			expect(condition.eval(4)).toBeFalse();
			expect(condition.eval(11)).toBeFalse();
		});

		it("handles zero-width collapsed ranges", () => {
			const inclusive = new RangeCondition(
				new GreaterThanCondition(column, 5, true),
				new LessThanCondition(column, 5, true),
			);
			const exclusive = new RangeCondition(
				new GreaterThanCondition(column, 5, false),
				new LessThanCondition(column, 5, false),
			);

			expect(inclusive.eval(5)).toBeTrue();
			expect(exclusive.eval(5)).toBeFalse();
		});
	});

	describe("asBoundedAnd", () => {
		it("returns an AndCondition with 2 children sharing the range boundaries", () => {
			const gtCond = new GreaterThanCondition(column, 5, true);
			const ltCond = new LessThanCondition(column, 10, false);
			const condition = new RangeCondition(gtCond, ltCond);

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
			const condition = new RangeCondition(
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

describe("LogicalComparisonCondition (AndCondition / OrCondition)", () => {
	it("constructor routes value conditions (eq, gt, lt, range, like, inArray, isNull) into valueConditions maps", () => {
		const condition = and(
			eq(column, 1),
			gt(column, 0),
			lt(column, 10),
			inArray(column, [1, 2]),
			isNull(nicknameColumn),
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

	describe("evalRow", () => {
		it("AndCondition requires all sub-conditions to match", () => {
			const cond = and(gt(column, 0), lt(column, 10));

			expect(cond.evalRow({ value: 5 })).toBeTrue();
			expect(cond.evalRow({ value: 0 })).toBeFalse();
			expect(cond.evalRow({ value: 10 })).toBeFalse();
			expect(cond.evalRow({ value: -1 })).toBeFalse();
		});

		it("OrCondition requires at least one sub-condition to match", () => {
			const cond = or(lt(column, 5), gt(column, 10));

			expect(cond.evalRow({ value: 3 })).toBeTrue();
			expect(cond.evalRow({ value: 12 })).toBeTrue();
			expect(cond.evalRow({ value: 7 })).toBeFalse();
		});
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
		expect(isNull(nicknameColumn)).toBeInstanceOf(IsNullCondition);
	});

	it("not returns a NotCondition", () => {
		expect(not(eq(column, 1))).toBeInstanceOf(NotCondition);
	});

	it("custom returns a CustomCondition", () => {
		expect(custom(column, (v) => v === 1)).toBeInstanceOf(CustomCondition);
	});

	it("and returns an AndCondition", () => {
		expect(and(eq(column, 1))).toBeInstanceOf(AndCondition);
	});

	it("or returns an OrCondition", () => {
		expect(or(eq(column, 1))).toBeInstanceOf(OrCondition);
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

describe("Type-level guards (factory `this:` parameters)", () => {
	it("reject non-sortable columns for value comparisons at compile time", () => {
		// `@ts-expect-error` suppresses the type error but the expression still executes
		// at runtime and would throw — keep the compile-time-only assertions unreachable.
		const typeOnlyUsage = () => {
			// @ts-expect-error - json columns lack sorting semantics
			eq(nestedColumn, { foo: "x" });
			// @ts-expect-error - json columns lack sorting semantics
			gt(nestedColumn, { bar: 1 });
			// @ts-expect-error - json columns lack sorting semantics
			inArray(nestedColumn, [{ foo: "x" }]);
		};

		expect(typeof typeOnlyUsage).toBe("function");
	});

	it("at runtime, non-sortable columns throw InvalidQuery from sortable constructs", () => {
		const err = expectInvalidQueryThrow(
			() => new EqualityCondition(nestedColumn, { foo: "x" } as never),
		);

		expect(err.message).toContain("lacks sorting semantics");
	});

	it("reject non-string columns for pattern matching at compile time", () => {
		// `@ts-expect-error` asserts the compile-time failure. The function is never
		// invoked, so the runtime throws don't fire — it exists only for the type check.
		const typeOnlyUsage = () => {
			// @ts-expect-error number columns do not store strings
			like(column, "10%");
			// @ts-expect-error number columns do not store strings
			ilike(column, /^1/i);
		};

		expect(typeof typeOnlyUsage).toBe("function");
	});

	it("isNull rejects non-nullable columns at compile time", () => {
		const neverCalled = () => {
			// @ts-expect-error non-nullable columns can never hold null
			isNull(column);

			// Alright!
			isNull(nicknameColumn);
		};

		expect(typeof neverCalled).toBe("function");
	});
});

describe("path-augmented columns", () => {
	it("getIdFromColumnLike handles the path-augmented branch", () => {
		const pathColumn = TestTable.columns.nested.keyPath("bar.baz");
		expect(pathColumn.keyPath).toBe("bar.baz");

		const condition = new EqualityCondition(pathColumn, "deep");

		// The id should embed the path, distinct from a different path on the same column.
		expect(condition.id).toContain("path:");
		expect(condition.id).not.toBe(
			new EqualityCondition(TestTable.columns.nested.keyPath("foo"), "deep").id,
		);
		expect(condition.eval("deep")).toBeTrue();
		expect(condition.eval("shallow")).toBeFalse();
	});
});

describe("null semantics", () => {
	const nullRow = { label: "x", nickname: null, value: 1 } as const;

	it("every comparison excludes null rows, both polarities (post-normalization)", () => {
		for (const condition of [
			eq(nicknameColumn, "a"),
			normalizeNotCondition(not(eq(nicknameColumn, "a"))),
			gt(nicknameColumn, "a"),
			normalizeNotCondition(not(gt(nicknameColumn, "a"))),
			inArray(nicknameColumn, ["a"]),
			normalizeNotCondition(not(inArray(nicknameColumn, ["a"]))),
			like(nicknameColumn, /a/),
			normalizeNotCondition(not(like(nicknameColumn, /a/))),
		]) {
			expect(condition?.evalRow(nullRow)).toBeFalse();
		}
	});

	it("null is opt-in via isNull only", () => {
		expect(isNull(nicknameColumn).evalRow(nullRow)).toBeTrue();
		expect(
			normalizeNotCondition(not(isNull(nicknameColumn)))?.evalRow(nullRow),
		).toBeFalse();
	});
});
