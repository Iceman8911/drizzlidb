// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
/** biome-ignore-all lint/style/noNonNullAssertion: <a tad annoying> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import type { Tagged } from "type-fest";
import type { Satisfies } from "../shared/types/util";
import { createTable } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import { number } from "./number";
import type { ColumnState } from "./shared/types/column-shape";
import { string } from "./string";

type TestColumnState = Satisfies<
	{
		inputType: string;
		outputType: string;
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
	readonly "~column": TestColumn;

	"~build"<TSelf extends ColumnBuilder<ColumnState>, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): TestColumn<TKey, TSelf["~state"]>;
	"~build"<TKey extends string>(
		table: string,
		key: TKey,
	): TestColumn<TKey, TState>;
	"~build"(table: string, key: string) {
		return new TestColumn(table, key, this["~cfg"]);
	}
}

class TestColumn<
	TName extends string = string,
	const TState extends ColumnState = ColumnState,
> extends Column<TName, TState> {}

const TestTable = createTable("Test", {
	bar: number(),
	foo: string(),
});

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

		const nullableColumn = nullableBuilder["~build"]("mock", "nickname");
		type nullableColumn = typeof nullableColumn;

		expectTypeOf<nullableColumn["$inferInsert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["$inferSelect"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["$inferUpdate"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultColumn = new TestColumnBuilder<TestColumnState>()
			.default("hello")
			["~build"]("mock", "status");
		type defaultColumn = typeof defaultColumn;

		expectTypeOf<defaultColumn["$inferInsert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["$inferSelect"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["$inferUpdate"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyColumn = new TestColumnBuilder<TestColumnState>()
			.readonly()
			["~build"]("mock", "updated_at");
		type readonlyColumn = typeof readonlyColumn;

		expectTypeOf<readonlyColumn["$inferInsert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});
});

describe(Column.name, () => {
	const makeBuilder = () => new TestColumnBuilder<TestColumnState>();

	const regularStringColumn = makeBuilder()["~build"]("mock", "foo");
	type regularStringColumn = typeof regularStringColumn;

	const computedStringColumn = makeBuilder()
		.computed((builder) =>
			builder
				.from(TestTable.columns.foo, TestTable.columns.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		)
		["~build"]("mock", "foo");
	type computedStringColumn = typeof computedStringColumn;

	const defaultStringColumn = makeBuilder()
		.default("hello")
		["~build"]("mock", "foo");
	type defaultStringColumn = typeof defaultStringColumn;

	const nullableStringColumn = makeBuilder()
		.nullable()
		["~build"]("mock", "foo");
	type nullableStringColumn = typeof nullableStringColumn;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		["~build"]("mock", "foo");
	type readonlyStringColumn = typeof readonlyStringColumn;

	it("should properly type inserts", () => {
		expectTypeOf<regularStringColumn["$inferInsert"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<computedStringColumn["$inferInsert"]>().toEqualTypeOf<{}>();

		expectTypeOf<defaultStringColumn["$inferInsert"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<nullableStringColumn["$inferInsert"]>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<readonlyStringColumn["$inferInsert"]>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type selects", () => {
		expectTypeOf<regularStringColumn["$inferSelect"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<computedStringColumn["$inferSelect"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<defaultStringColumn["$inferSelect"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<nullableStringColumn["$inferSelect"]>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<readonlyStringColumn["$inferSelect"]>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type updates", () => {
		expectTypeOf<regularStringColumn["$inferUpdate"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<computedStringColumn["$inferUpdate"]>().toEqualTypeOf<{}>();

		expectTypeOf<defaultStringColumn["$inferUpdate"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<nullableStringColumn["$inferUpdate"]>().toEqualTypeOf<{
			foo?: string | null;
		}>();

		expectTypeOf<readonlyStringColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	describe("Column string coercion", () => {
		const COL_NAME = "colName";
		const builder = new TestColumnBuilder();
		const col = builder["~build"]("table", COL_NAME);

		it("should coerce columns to their names in string contexts", () => {
			expect(`${col}`).toBe(COL_NAME);
			expect(col.toString()).toBe(COL_NAME);
			expect(String(col)).toBe(COL_NAME);
			// biome-ignore lint/style/useTemplate: <Testing purposes>
			expect(col + "").toBe(COL_NAME);
		});

		it("should throw on numeric coercion", () => {
			expectToThrowDrizzlidbError(
				() => +col,
				DrizzlidbErrorCodeEnum.InternalError,
			);
			expectToThrowDrizzlidbError(
				() => Number(col),
				DrizzlidbErrorCodeEnum.InternalError,
			);
		});
	});
});
