// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";

import type { Tagged } from "type-fest";
import { createTable } from "..";
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { BaseColumn, BaseColumnBuilder } from "./base";
import { NumberColumnBuilder } from "./number";
import { ColumnIndexTypeEnum } from "./shared/enum";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_DefaultBaseColumnState,
} from "./shared/types/column-shape";
import { StringColumnBuilder } from "./string";

type StringColumnState = Satisfies<
	{
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: string;
		};
		other: { dbType: string };
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: string;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: string;
			hasUpdateVal: false;
		};
	},
	ColumnShape_BaseColumnState
>;

/** Since `BaseColumnBuilder` is abstract, we extend it with a dummy wrapper. */
class TestColumnBuilder<
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_DefaultBaseColumnState,
> extends BaseColumnBuilder<TGenerics> {
	"~type" = ColumnTypeEnum.Custom;

	"~build"<TSelf extends BaseColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BaseColumn<TKey, TSelf["~state"]>;
	"~build"<TSelf extends TestColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): TestColumn<TKey, TSelf["~state"]>;
	"~build"(table: Table, key: string) {
		return new TestColumn(table, key, this["~cfg"]) as never;
	}
}

class TestColumn<
	TName extends string = string,
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> extends BaseColumn<TName, TGenerics> {
	"~type" = ColumnTypeEnum.Custom;
}

const TestTable = createTable("Test", {
	bar: NumberColumnBuilder(),
	foo: StringColumnBuilder(),
});

describe(BaseColumnBuilder.name, () => {
	it("builders derive column names from the build key", () => {
		const builder = new TestColumnBuilder();
		const table = {} as Table;
		const col = builder["~build"](table, "colName");

		expect(col.name).toBe("colName");
		expect(col.table).toBe(table);
	});

	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<StringColumnState>();
		type builder = (typeof builder)["~state"];

		expectTypeOf<builder["insertSurface"]["valueType"]>().toBeString;
		expectTypeOf<builder["selectSurface"]["valueType"]>().toBeString;
		expectTypeOf<builder["updateSurface"]["valueType"]>().toBeString;

		const brandedBuilder = builder.brand("testBrand");
		type brandedBuilder = (typeof brandedBuilder)["~state"];

		expectTypeOf<brandedBuilder["insertSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
		expectTypeOf<brandedBuilder["selectSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
		expectTypeOf<brandedBuilder["updateSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
	});

	it("should store a computation callback", () => {
		const builderWithComputation = new TestColumnBuilder().computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		);

		expect(builderWithComputation["~cfg"].computation).not.toBeUndefined();
	});

	it("should apply default configuration", () => {
		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default(
			"hello",
		);
		const defaultBuilderConfig = defaultBuilder["~cfg"];
		expect(defaultBuilderConfig.defaultVal).toBe("hello");
		expect(defaultBuilderConfig.isNullable).toBe(false);
	});

	it("should create indexed and unique index configuration", () => {
		const indexBuilder = new TestColumnBuilder<StringColumnState>().index({
			name: "name_idx",
		});

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});

		expect(indexBuilder["~cfg"].idxs?.[0].name).toBe("name_idx");
		expect(indexBuilder["~cfg"].idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Index,
		);
		const uniqueBuilderConfig = uniqueBuilder["~cfg"];

		expect(uniqueBuilderConfig.idxs?.[0].name).toBe("email_unique_idx");
		expect(uniqueBuilderConfig.idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Unique,
		);
	});

	it("should configure primary key columns correctly", () => {
		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		const primaryBuilderConfig = primaryBuilder["~cfg"];

		expect(primaryBuilderConfig.idxs?.[0].name).toBe("id_primary_idx");
		expect(primaryBuilderConfig.idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Primary,
		);
		expect(primaryBuilderConfig.isNullable).toBe(false);
	});

	it("should normalize whitespace in index paths", () => {
		// `path` is typed as `string | never` for non-object builders, so we cast
		const builder = new TestColumnBuilder<StringColumnState>().index({
			path: "foo . bar . baz" as never,
		});

		expect(builder["~cfg"].idxs?.[0].path).toBe("foo.bar.baz");
	});

	it("should reject index paths with sub-paths starting with numbers", () => {
		// Top-level numeric sub-path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<StringColumnState>().index({
					path: "1foo" as never,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		// Numeric sub-path in a nested path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<StringColumnState>().index({
					path: "foo.0bar" as never,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();
		const readonlyBuilderConfig = readonlyBuilder["~cfg"];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update(
			() => "next",
		);

		expect(updateBuilder["~cfg"].updater).toBeInstanceOf(Function);
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder =
			new TestColumnBuilder<StringColumnState>().validate(
				(val) => val.length > 0,
			);

		expect(validatedBuilder["~cfg"].validator?.[0]).toBeInstanceOf(Function);
		expectTypeOf<
			(typeof validatedBuilder)["~state"]["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
	});

	it("should not allow repeat chaining for repeated builder calls", () => {
		const computedBuilder = new TestColumnBuilder().computed((builder) =>
			builder.from(TestTable.cols.bar).map((bar) => bar + 1),
		);

		expectToThrowDrizzlidbError(() => {
			const doubleComputed = computedBuilder.computed((builder) =>
				builder
					.from(TestTable.cols.foo, TestTable.cols.bar)
					.map((foo, bar) => `${foo} ${bar}`),
			);
			expectTypeOf(doubleComputed).toBeString;
		}, DrizzlidbErrorCodeEnum.InvalidSchema);

		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default(
			"hello",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(defaultBuilder.default("hello")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const nullableBuilder =
			new TestColumnBuilder<StringColumnState>().nullable();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(nullableBuilder.nullable()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		expectToThrowDrizzlidbError(
			() => expectTypeOf(primaryBuilder.primary()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(readonlyBuilder.readonly()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update(
			() => "next",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(updateBuilder.update(() => "next")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(uniqueBuilder.unique({ name: "email_unique_idx" }))
					.toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<StringColumnState>()
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)["~state"];
		const nullableColumn = nullableBuilder["~build"]({} as never, "nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder["~cfg"].validator).toHaveLength(1);
		expectTypeOf<
			nullableBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<nullableColumn["insert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["select"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["update"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultBuilder = new TestColumnBuilder<StringColumnState>()
			.default("hello")
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)["~state"];
		const defaultColumn = defaultBuilder["~build"]({} as never, "status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder["~cfg"].idxs?.[0]?.name).toBe("status_idx");
		expectTypeOf<
			defaultBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<defaultColumn["insert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["select"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["update"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyBuilder = new TestColumnBuilder<StringColumnState>()
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)["~state"];
		const readonlyColumn = readonlyBuilder["~build"]({} as never, "updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder["~cfg"].idxs?.[0]?.name).toBe("updated_at_idx");
		expectTypeOf<
			readonlyBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<readonlyColumn["insert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["select"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<StringColumnState>()
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)["~state"];
		const nullableColumn = nullableBuilder["~build"]({} as never, "nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder["~cfg"].validator).toHaveLength(1);
		expectTypeOf<
			nullableBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<nullableColumn["insert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["select"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["update"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultBuilder = new TestColumnBuilder<StringColumnState>()
			.default("hello")
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)["~state"];
		const defaultColumn = defaultBuilder["~build"]({} as never, "status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder["~cfg"].idxs?.[0]?.name).toBe("status_idx");
		expectTypeOf<
			defaultBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<defaultColumn["insert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["select"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["update"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyBuilder = new TestColumnBuilder<StringColumnState>()
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)["~state"];
		const readonlyColumn = readonlyBuilder["~build"]({} as never, "updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder["~cfg"].idxs?.[0]?.name).toBe("updated_at_idx");
		expectTypeOf<
			readonlyBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<readonlyColumn["insert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["select"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["update"]>().toEqualTypeOf<{}>();
	});
});

describe(BaseColumn.name, () => {
	const makeBuilder = () => new TestColumnBuilder<StringColumnState>();

	const regularStringColumn = makeBuilder()["~build"]({} as never, "foo");
	type regularStringColumn = typeof regularStringColumn.$infer;

	const computedStringColumn = makeBuilder()
		.computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		)
		["~build"]({} as never, "foo");
	type computedStringColumn = typeof computedStringColumn.$infer;

	const defaultStringColumn = makeBuilder()
		.default("hello")
		["~build"]({} as never, "foo");
	type defaultStringColumn = typeof defaultStringColumn.$infer;

	const nullableStringColumn = makeBuilder()
		.nullable()
		["~build"]({} as never, "foo");
	type nullableStringColumn = typeof nullableStringColumn.$infer;

	const primaryStringColumn = makeBuilder()
		.primary()
		["~build"]({} as never, "foo");
	type primaryStringColumn = typeof primaryStringColumn.$infer;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		["~build"]({} as never, "foo");
	type readonlyStringColumn = typeof readonlyStringColumn.$infer;

	const uniqueStringColumn = makeBuilder()
		.unique()
		["~build"]({} as never, "foo");
	type uniqueStringColumn = typeof uniqueStringColumn.$infer;

	it("should properly type inserts", () => {
		expectTypeOf<regularStringColumn["insert"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<computedStringColumn["insert"]>().toEqualTypeOf<{}>();

		expectTypeOf<defaultStringColumn["insert"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<nullableStringColumn["insert"]>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<primaryStringColumn["insert"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<readonlyStringColumn["insert"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<uniqueStringColumn["insert"]>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type selects", () => {
		expectTypeOf<regularStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<computedStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<defaultStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<nullableStringColumn["select"]>().toEqualTypeOf<{
			foo: string | null;
		}>();

		expectTypeOf<primaryStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<readonlyStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();

		expectTypeOf<uniqueStringColumn["select"]>().toEqualTypeOf<{
			foo: string;
		}>();
	});

	it("should properly type updates", () => {
		expectTypeOf<regularStringColumn["update"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<computedStringColumn["update"]>().toEqualTypeOf<{}>();

		expectTypeOf<defaultStringColumn["update"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<nullableStringColumn["update"]>().toEqualTypeOf<{
			foo?: string | null;
		}>();

		expectTypeOf<primaryStringColumn["update"]>().toEqualTypeOf<{
			foo?: string;
		}>();

		expectTypeOf<readonlyStringColumn["update"]>().toEqualTypeOf<{}>();

		expectTypeOf<uniqueStringColumn["update"]>().toEqualTypeOf<{
			foo?: string;
		}>();
	});
});
