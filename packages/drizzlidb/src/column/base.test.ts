// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import type { Tagged } from "type-fest";
import { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import type { Satisfies } from "../shared/types/util";
import { createTable, type Table } from "../table/table";
import { BaseColumn, BaseColumnBuilder } from "./base";
import { NumberColumnBuilder } from "./number";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import { ColumnHelper_Type } from "./shared/column-helpers";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type {
	ColumnCanBe_Computed,
	ColumnCanBe_Default,
	ColumnCanBe_Nullable,
	ColumnCanBe_PrimaryIndex,
	ColumnCanBe_Readonly,
	ColumnCanBe_RegularIndex,
	ColumnCanBe_UniqueIndex,
	ColumnCanBe_Update,
} from "./shared/types/column-guards";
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
	[ColumnBuilderHelper_Type] = ColumnTypeEnum.Custom;

	[ColumnBuilderHelper_Build]<
		TSelf extends BaseColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BaseColumn<TKey, TSelf[ColumnBuilderHelper_State]>;
	[ColumnBuilderHelper_Build]<
		TSelf extends TestColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): TestColumn<TKey, TSelf[ColumnBuilderHelper_State]>;
	[ColumnBuilderHelper_Build](table: Table, key: string) {
		return new TestColumn(
			table,
			key,
			this[ColumnBuilderHelper_Config],
		) as never;
	}
}

class TestColumn<
	TName extends string = string,
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> extends BaseColumn<TName, TGenerics> {
	[ColumnHelper_Type] = ColumnTypeEnum.Custom;

	constructor(
		table: Table,
		name: TName,
		config: ColumnConfig_BaseColumnBuilder<TGenerics>,
	) {
		super(table, name, config);
	}
}

const TestTable = createTable("Test", {
	bar: NumberColumnBuilder(),
	foo: StringColumnBuilder(),
});

describe(BaseColumnBuilder.name, () => {
	it("builders derive column names from the build key", () => {
		const builder = new TestColumnBuilder();
		const table = {} as Table;
		const col = builder[ColumnBuilderHelper_Build](table, "colName");

		expect(col.name).toBe("colName");
		expect(col.table).toBe(table);
	});

	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<StringColumnState>();
		type builder = (typeof builder)[ColumnBuilderHelper_State];

		expectTypeOf<builder["insertSurface"]["valueType"]>().toBeString();
		expectTypeOf<builder["selectSurface"]["valueType"]>().toBeString();
		expectTypeOf<builder["updateSurface"]["valueType"]>().toBeString();

		const brandedBuilder = builder.brand("testBrand");
		type brandedBuilder = (typeof brandedBuilder)[ColumnBuilderHelper_State];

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

	it("should store a computation callback typewise and during runtime", () => {
		const builderWithComputation = new TestColumnBuilder().computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		);
		type builderWithComputation =
			(typeof builderWithComputation)[ColumnBuilderHelper_State];

		expect(
			builderWithComputation[ColumnBuilderHelper_Config].computation,
		).not.toBeUndefined();
		expectTypeOf<
			ColumnCanBe_Computed<builderWithComputation>
		>().toEqualTypeOf<false>();
	});

	it("should apply default configuration and preserve type-level state", () => {
		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default({
			value: "hello",
		});
		const defaultBuilderConfig = defaultBuilder[ColumnBuilderHelper_Config];
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper_State];

		expect(defaultBuilderConfig.defaultVal).toBe("hello");
		expect(defaultBuilderConfig.isNullable).toBe(false);
		expectTypeOf<ColumnCanBe_Default<defaultBuilder>>().toEqualTypeOf<false>();
		expectTypeOf<ColumnCanBe_Nullable<defaultBuilder>>().toEqualTypeOf<true>();
	});

	it("should create indexed and unique index configuration", () => {
		const indexBuilder = new TestColumnBuilder<StringColumnState>().index({
			name: "name_idx",
		});
		type indexBuilder = (typeof indexBuilder)[ColumnBuilderHelper_State];

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});
		type uniqueBuilder = (typeof uniqueBuilder)[ColumnBuilderHelper_State];

		expect(indexBuilder[ColumnBuilderHelper_Config].indexName).toBe("name_idx");
		expectTypeOf<
			ColumnCanBe_RegularIndex<indexBuilder>
		>().toEqualTypeOf<false>();

		const uniqueBuilderConfig = uniqueBuilder[ColumnBuilderHelper_Config];

		expect(uniqueBuilderConfig.indexName).toBe("email_unique_idx");
		expect(uniqueBuilderConfig.isUniqueIndex).toBe(true);
		expectTypeOf<
			ColumnCanBe_UniqueIndex<uniqueBuilder>
		>().toEqualTypeOf<false>();
	});

	it("should configure primary key columns correctly", () => {
		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		const primaryBuilderConfig = primaryBuilder[ColumnBuilderHelper_Config];

		type primaryBuilder = (typeof primaryBuilder)[ColumnBuilderHelper_State];

		expect(primaryBuilderConfig.indexName).toBe("id_primary_idx");
		expect(primaryBuilderConfig.isPrimaryKey).toBe(true);
		expect(primaryBuilderConfig.isUniqueIndex).toBe(true);
		expect(primaryBuilderConfig.isNullable).toBe(false);
		expectTypeOf<
			ColumnCanBe_PrimaryIndex<primaryBuilder>
		>().toEqualTypeOf<false>();
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper_State];
		const readonlyBuilderConfig = readonlyBuilder[ColumnBuilderHelper_Config];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();
		expectTypeOf<
			ColumnCanBe_Readonly<readonlyBuilder>
		>().toEqualTypeOf<false>();

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update({
			value: () => "next",
		});
		type updateBuilder = (typeof updateBuilder)[ColumnBuilderHelper_State];

		expect(updateBuilder[ColumnBuilderHelper_Config].updater).toBeInstanceOf(
			Function,
		);
		expectTypeOf<ColumnCanBe_Update<updateBuilder>>().toEqualTypeOf<false>();
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder =
			new TestColumnBuilder<StringColumnState>().validate(
				(val) => val.length > 0,
			);

		expect(
			validatedBuilder[ColumnBuilderHelper_Config].validator?.[0],
		).toBeInstanceOf(Function);
		expectTypeOf<
			(typeof validatedBuilder)[ColumnBuilderHelper_State]["insertSurface"]["valueType"]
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
			expectTypeOf(doubleComputed).toBeString();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);

		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default({
			value: "hello",
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(defaultBuilder.default({ value: "hello" })).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const nullableBuilder =
			new TestColumnBuilder<StringColumnState>().nullable();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(nullableBuilder.nullable()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		expectToThrowDrizzlidbError(
			() => expectTypeOf(primaryBuilder.primary()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(readonlyBuilder.readonly()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update({
			value: () => "next",
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(
					updateBuilder.update({ value: () => "next" }),
				).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(
					uniqueBuilder.unique({ name: "email_unique_idx" }),
				).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<StringColumnState>()
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)[ColumnBuilderHelper_State];
		const nullableColumn = nullableBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"nickname",
		);
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder[ColumnBuilderHelper_Config].validator).toHaveLength(
			1,
		);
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
			.default({ value: "active" })
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper_State];
		const defaultColumn = defaultBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"status",
		);
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder[ColumnBuilderHelper_Config].indexName).toBe(
			"status_idx",
		);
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
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper_State];
		const readonlyColumn = readonlyBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"updated_at",
		);
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder[ColumnBuilderHelper_Config].indexName).toBe(
			"updated_at_idx",
		);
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
		type nullableBuilder = (typeof nullableBuilder)[ColumnBuilderHelper_State];
		const nullableColumn = nullableBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"nickname",
		);
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder[ColumnBuilderHelper_Config].validator).toHaveLength(
			1,
		);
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
			.default({ value: "active" })
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper_State];
		const defaultColumn = defaultBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"status",
		);
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder[ColumnBuilderHelper_Config].indexName).toBe(
			"status_idx",
		);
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
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper_State];
		const readonlyColumn = readonlyBuilder[ColumnBuilderHelper_Build](
			{} as never,
			"updated_at",
		);
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder[ColumnBuilderHelper_Config].indexName).toBe(
			"updated_at_idx",
		);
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

	const regularStringColumn = makeBuilder()[ColumnBuilderHelper_Build](
		{} as never,
		"foo",
	);
	type regularStringColumn = typeof regularStringColumn.$infer;

	const computedStringColumn = makeBuilder()
		.computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		)
		[ColumnBuilderHelper_Build]({} as never, "foo");
	type computedStringColumn = typeof computedStringColumn.$infer;

	const defaultStringColumn = makeBuilder()
		.default({ value: "" })
		[ColumnBuilderHelper_Build]({} as never, "foo");
	type defaultStringColumn = typeof defaultStringColumn.$infer;

	const nullableStringColumn = makeBuilder()
		.nullable()
		[ColumnBuilderHelper_Build]({} as never, "foo");
	type nullableStringColumn = typeof nullableStringColumn.$infer;

	const primaryStringColumn = makeBuilder()
		.primary()
		[ColumnBuilderHelper_Build]({} as never, "foo");
	type primaryStringColumn = typeof primaryStringColumn.$infer;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		[ColumnBuilderHelper_Build]({} as never, "foo");
	type readonlyStringColumn = typeof readonlyStringColumn.$infer;

	const uniqueStringColumn = makeBuilder()
		.unique()
		[ColumnBuilderHelper_Build]({} as never, "foo");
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
