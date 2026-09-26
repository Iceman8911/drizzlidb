// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
/** biome-ignore-all lint/style/noNonNullAssertion: <a tad annoying> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import type { Tagged } from "type-fest";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import type { Satisfies } from "../shared/types/util";
import { createTable, type Table } from "../table/table";
import { areColumnLikesEqual, Column, ColumnBuilder } from "./base";
import { json } from "./json";
import { number } from "./number";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";
import type { ColumnState } from "./shared/types/column-shape";
import { string } from "./string";

type TestColumnState = Satisfies<
	{
		inputType: string;
		outputType: string;
		isIndexable: true;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	ColumnState
>;

/** Since `BaseColumnBuilder` is abstract, we extend it with a dummy wrapper. */
class TestColumnBuilder<
	const TState extends TestColumnState = TestColumnState,
> extends ColumnBuilder<TState> {
	readonly "~column": TestColumn<string, string, TState>;

	"~build"<
		TSelf extends ColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): TestColumn<TTableName, TKey, TSelf["~state"]>;
	"~build"<const TTableName extends string, TKey extends string>(
		table: Table<TTableName>,
		key: TKey,
	): TestColumn<TTableName, TKey, TState>;
	"~build"(table: Table, key: string) {
		return new TestColumn(table, key, this["~cfg"]);
	}
}

class TestColumn<
	const TTableName extends string = string,
	TName extends string = string,
	const TState extends ColumnState = ColumnState,
> extends Column<TTableName, TName, TState> {
	declare "~builder": TestColumnBuilder;
	readonly "~rawCost" = ColumnCostEnum.Average;
	readonly "~type" = ColumnTypeEnum.String;
}

const TestTable = createTable(
	"Test",
	{
		bar: number(),
		baz: json<{ lorem: string }>(),
		foo: string().nullable(),
	},
	({ bar }, { pk }) => [pk().on(bar)],
);

const mockTable = createMockTableReference();
const mockTestTable = createMockTableReference("Test");
const mockOtherTable = createMockTableReference("Other");

describe(ColumnBuilder.name, () => {
	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<TestColumnState>();
		expectTypeOf<(typeof builder)["~state"]["inputType"]>().toBeString;
		expectTypeOf<(typeof builder)["~state"]["outputType"]>().toBeString;

		// Branding is a runtime-only distinction — the branded builder is structurally the same.
		const brandedBuilder = builder.brand("testBrand");
		expectTypeOf<(typeof brandedBuilder)["~state"]["inputType"]>()
			.toEqualTypeOf<Tagged<string, "testBrand">>;
		expectTypeOf<(typeof brandedBuilder)["~state"]["outputType"]>()
			.toEqualTypeOf<Tagged<string, "testBrand">>;
	});

	it("should store a computation callback", () => {
		const builderWithComputation = new TestColumnBuilder().computed((builder) =>
			builder
				.from(TestTable.columns.foo, TestTable.columns.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		);

		expect(builderWithComputation["~cfg"].computation).not.toBeUndefined();
	});

	it("should apply default configuration", () => {
		const defaultBuilder = new TestColumnBuilder<TestColumnState>().default(
			"hello",
		);
		const defaultBuilderConfig = defaultBuilder["~cfg"];
		expect(defaultBuilderConfig.defaultVal).toEqual({
			kind: "val",
			val: "hello",
		});
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder = new TestColumnBuilder<TestColumnState>().readonly();
		const readonlyBuilderConfig = readonlyBuilder["~cfg"];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();

		const updateBuilder = new TestColumnBuilder<TestColumnState>().update(
			() => "next",
		);

		expect(updateBuilder["~cfg"].updater).toEqual({
			cb: expect.any(Function),
			kind: "cb",
		});
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder = new TestColumnBuilder<TestColumnState>().validate(
			(val) => typeof val === "string" && val.length > 0,
		);

		expect(validatedBuilder["~cfg"].validators?.[0]).toBeInstanceOf(Function);
	});

	it("should not allow repeat chaining for repeated builder calls", () => {
		const computedBuilder = new TestColumnBuilder().computed((builder) =>
			builder.from(TestTable.columns.bar).map((bar) => String(bar)),
		);

		expectToThrowDrizzlidbError(() => {
			computedBuilder.computed((builder) =>
				builder
					.from(TestTable.columns.foo, TestTable.columns.bar)
					.map((foo, bar) => `${foo} ${bar}`),
			);
		}, DrizzlidbErrorCodeEnum.InvalidSchema);

		const defaultBuilder = new TestColumnBuilder<TestColumnState>().default(
			"hello",
		);

		expectToThrowDrizzlidbError(
			() => defaultBuilder.default("hello"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const nullableBuilder = new TestColumnBuilder<TestColumnState>().nullable();

		expectToThrowDrizzlidbError(
			() => nullableBuilder.nullable(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const readonlyBuilder = new TestColumnBuilder<TestColumnState>().readonly();

		expectToThrowDrizzlidbError(
			() => readonlyBuilder.readonly(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const updateBuilder = new TestColumnBuilder<TestColumnState>().update(
			() => "next",
		);

		expectToThrowDrizzlidbError(
			() => updateBuilder.update(() => "next"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<TestColumnState>()
			.nullable()
			.validate((val) => typeof val === "string" && val.length > 0);

		expect(nullableBuilder["~cfg"].validators).toHaveLength(1);

		const nullableColumn = nullableBuilder["~build"](mockTable, "nickname");
		type nullableColumn = typeof nullableColumn;

		expectTypeOf<
			InferColumnTypeAsObject<nullableColumn, "insert">
		>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<nullableColumn, "select">
		>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<nullableColumn, "update">
		>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultColumn = new TestColumnBuilder<TestColumnState>()
			.default("hello")
			["~build"](mockTable, "status");
		type defaultColumn = typeof defaultColumn;

		expectTypeOf<
			InferColumnTypeAsObject<defaultColumn, "insert">
		>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<defaultColumn, "select">
		>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<defaultColumn, "update">
		>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyColumn = new TestColumnBuilder<TestColumnState>()
			.readonly()
			["~build"](mockTable, "updated_at");
		type readonlyColumn = typeof readonlyColumn;

		expectTypeOf<
			InferColumnTypeAsObject<readonlyColumn, "insert">
		>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<readonlyColumn, "select">
		>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<readonlyColumn, "update">
		>().toEqualTypeOf<{}>();
	});
});

describe(Column.name, () => {
	const makeBuilder = () => new TestColumnBuilder<TestColumnState>();

	const regularStringColumn = makeBuilder()["~build"](mockTable, "foo");
	type regularStringColumn = typeof regularStringColumn;

	const computedStringColumn = makeBuilder()
		.computed((builder) =>
			builder
				.from(TestTable.columns.foo, TestTable.columns.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		)
		["~build"](mockTable, "foo");
	type computedStringColumn = typeof computedStringColumn;

	const defaultStringColumn = makeBuilder()
		.default("hello")
		["~build"](mockTable, "foo");
	type defaultStringColumn = typeof defaultStringColumn;

	const nullableStringColumn = makeBuilder()
		.nullable()
		["~build"](mockTable, "foo");
	type nullableStringColumn = typeof nullableStringColumn;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		["~build"](mockTable, "foo");
	type readonlyStringColumn = typeof readonlyStringColumn;

	it("should properly type inserts", () => {
		expectTypeOf<
			InferColumnTypeAsObject<regularStringColumn, "insert">
		>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<computedStringColumn, "insert">
		>().toEqualTypeOf<{}>();

		expectTypeOf<
			InferColumnTypeAsObject<defaultStringColumn, "insert">
		>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<nullableStringColumn, "insert">
		>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<readonlyStringColumn, "insert">
		>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type selects", () => {
		expectTypeOf<
			InferColumnTypeAsObject<regularStringColumn, "select">
		>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<computedStringColumn, "select">
		>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<defaultStringColumn, "select">
		>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<nullableStringColumn, "select">
		>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<readonlyStringColumn, "select">
		>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type updates", () => {
		expectTypeOf<
			InferColumnTypeAsObject<regularStringColumn, "update">
		>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<computedStringColumn, "update">
		>().toEqualTypeOf<{}>();

		expectTypeOf<
			InferColumnTypeAsObject<defaultStringColumn, "update">
		>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<nullableStringColumn, "update">
		>().toEqualTypeOf<{
			foo?: string | null;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<readonlyStringColumn, "update">
		>().toEqualTypeOf<{}>();
	});

	describe("Column string coercion", () => {
		const COL_NAME = "colName";
		const builder = new TestColumnBuilder();
		const col = builder["~build"](mockTable, COL_NAME);

		it("should coerce columns to their names in string contexts", () => {
			expect(`${col}`).toBe(COL_NAME);
			expect(col.toString()).toBe(COL_NAME);
			expect(String(col)).toBe(COL_NAME);
			// biome-ignore lint/style/useTemplate: <Testing purposes>
			expect(col + "").toBe(COL_NAME);
		});
	});

	describe("write-path: ~onInsert / ~onUpdate", () => {
		it("should throw ConstraintViolation for null on a non-nullable column", () => {
			expectToThrowDrizzlidbError(
				() => string()["~build"](mockTable, "str")["~onInsert"](null),
				DrizzlidbErrorCodeEnum.ConstraintViolation,
			);
		});

		it("should pass null through on a nullable column", () => {
			const col = string().nullable()["~build"](mockTable, "str");
			expect(col["~onInsert"](null)).toBeNull();
		});

		it("should run registered validators and propagate custom messages", () => {
			const col = string()
				.validate((v) => v.startsWith("x") || "must start with x")
				["~build"](mockTable, "str");

			expect(col["~onInsert"]("x9")).toBe("x9");

			const err = expectToThrowDrizzlidbError(
				() => col["~onInsert"]("nope"),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
			expect(err.message).toBe("must start with x");
		});

		it("should use defaultVal on insert when value is undefined", () => {
			const col = string().default("fallback")["~build"](mockTable, "str");
			expect(col["~onInsert"](undefined)).toBe("fallback");
			expect(col["~onInsert"]("explicit")).toBe("explicit");
		});

		it("should use callback defaultVal on insert", () => {
			const col = number()
				.default(() => 99)
				["~build"](mockTable, "n");
			expect(col["~onInsert"](undefined)).toBe(99);
		});

		it("should throw on undefined insert for a required column with no default", () => {
			expectToThrowDrizzlidbError(
				() => string()["~build"](mockTable, "str")["~onInsert"](undefined),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("should use updater on update when value is undefined", () => {
			const col = number()
				.update(() => 7)
				["~build"](mockTable, "n");
			expect(col["~onUpdate"](undefined)).toBe(7);
		});

		it("should return undefined for absent update value with no updater (partial update no-op)", () => {
			expect(
				string()["~build"](mockTable, "str")["~onUpdate"](undefined),
			).toBeUndefined();
		});

		it("should throw ValidationError when updating a readonly column", () => {
			const col = string().readonly()["~build"](mockTable, "str");
			expectToThrowDrizzlidbError(
				() => col["~onUpdate"]("x"),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});
	});
});

describe(areColumnLikesEqual, () => {
	it("returns `true` for equivalent column-likes", () => {
		const columnLike1 = TestTable.c.foo;
		const columnLike2 = string().nullable()["~build"](mockTestTable, "foo");

		expect(
			areColumnLikesEqual(columnLike1, columnLike2, columnLike1, columnLike2),
		).toBeTrue();

		const columnLike3 = TestTable.c.baz.keyPath("lorem");
		const columnLike4 = json<{ lorem: string }>()
			["~build"](mockTestTable, "baz")
			.keyPath("lorem");

		expect(
			areColumnLikesEqual(columnLike3, columnLike4, columnLike3, columnLike4),
		).toBeTrue();
	});

	it("returns `false` for non-equivalent column-likes", () => {
		// Different table name → different column id
		const differentTable1 = TestTable.c.foo;
		const differentTable2 = string()
			.nullable()
			["~build"](mockOtherTable, "foo");

		expect(
			areColumnLikesEqual(
				differentTable1,
				differentTable2,
				differentTable1,
				differentTable2,
			),
		).toBeFalse();

		// Different column name → different column id
		const differentName1 = TestTable.c.foo;
		const differentName2 = string().nullable()["~build"](mockTestTable, "bar");

		expect(areColumnLikesEqual(differentName1, differentName2)).toBeFalse();

		// Same column id but different key path
		const differentKeyPath1 = TestTable.c.baz.keyPath("lorem");
		const differentKeyPath2 = json<{ lorem: string; ipsum: number }>()
			["~build"](mockTestTable, "baz")
			.keyPath("ipsum");

		expect(
			areColumnLikesEqual(differentKeyPath1, differentKeyPath2),
		).toBeFalse();

		// One has a key path, the other does not
		const withKeyPath = TestTable.c.baz.keyPath("lorem");
		const withoutKeyPath = json<{ lorem: string }>()["~build"](
			mockTestTable,
			"baz",
		);

		expect(areColumnLikesEqual(withKeyPath, withoutKeyPath)).toBeFalse();
	});
});
