// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import type { Tagged } from "type-fest";
import { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import type { Satisfies } from "../shared/types/util";
import { BaseColumn, BaseColumnBuilder } from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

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
	SharedColumnTypeUtil.Shape.BaseColumnState
>;

/** Since `BaseColumnBuilder` is abstract, we extend it with a dummy wrapper. */
class TestColumnBuilder<
	const TName extends string = string,
	const TGenerics extends
		SharedColumnTypeUtil.Shape.BaseColumnState = SharedColumnTypeUtil.Shape.DefaultBaseColumnState,
> extends BaseColumnBuilder<TName, TGenerics> {
	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Custom;

	[ColumnBuilderHelper.Build]<
		TSelf extends BaseColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BaseColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	>;
	[ColumnBuilderHelper.Build]<
		TSelf extends TestColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): TestColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	>;
	[ColumnBuilderHelper.Build](key: string) {
		return new TestColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export class TestColumn<
	TName extends string = string,
	const TGenerics extends
		SharedColumnTypeUtil.Shape.BaseColumnState = SharedColumnTypeUtil.Shape.BaseColumnState,
> extends BaseColumn<TName, TGenerics> {
	[ColumnHelper.Type] = ColumnTypeEnum.Custom;
}

describe(BaseColumnBuilder.name, () => {
	it("should preserve the name on its type and during runtime", () => {
		const namedBuilderName = "namedBuilder";
		const namedBuilder = new TestColumnBuilder(namedBuilderName);

		expect(namedBuilder.name).toBe(namedBuilderName);
		expectTypeOf(namedBuilderName).toEqualTypeOf(namedBuilderName);
	});

	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<"toBrand", StringColumnState>(
			"toBrand",
		);
		type builder = (typeof builder)[ColumnBuilderHelper.State];

		expectTypeOf<builder["insertSurface"]["valueType"]>().toBeString();
		expectTypeOf<builder["selectSurface"]["valueType"]>().toBeString();
		expectTypeOf<builder["updateSurface"]["valueType"]>().toBeString();

		const brandedBuilder = builder.brand("testBrand");
		type brandedBuilder = (typeof brandedBuilder)[ColumnBuilderHelper.State];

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
		const builderWithComputation = new TestColumnBuilder().computed({
			compute: () => "foo",
		});
		type builderWithComputation =
			(typeof builderWithComputation)[ColumnBuilderHelper.State];

		expect(
			builderWithComputation[ColumnBuilderHelper.Config].computation,
		).not.toBeUndefined();
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.Computed<builderWithComputation>
		>().toEqualTypeOf<false>();
	});

	it("should apply default configuration and preserve type-level state", () => {
		const defaultBuilder = new TestColumnBuilder<"col", StringColumnState>(
			"col",
		).default({ value: "hello" });
		const defaultBuilderConfig = defaultBuilder[ColumnBuilderHelper.Config];
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper.State];

		expect(defaultBuilderConfig.defaultVal).toBe("hello");
		expect(defaultBuilderConfig.isNullable).toBe(false);
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.Default<defaultBuilder>
		>().toEqualTypeOf<false>();
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.Nullable<defaultBuilder>
		>().toEqualTypeOf<true>();
	});

	it("should create indexed and unique index configuration", () => {
		const indexBuilder = new TestColumnBuilder<"name", StringColumnState>(
			"name",
		).index({ name: "name_idx" });
		type indexBuilder = (typeof indexBuilder)[ColumnBuilderHelper.State];

		const uniqueBuilder = new TestColumnBuilder<"email", StringColumnState>(
			"email",
		).unique({ name: "email_unique_idx" });
		type uniqueBuilder = (typeof uniqueBuilder)[ColumnBuilderHelper.State];

		expect(indexBuilder[ColumnBuilderHelper.Config].indexName).toBe("name_idx");
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.RegularIndex<indexBuilder>
		>().toEqualTypeOf<false>();

		const uniqueBuilderConfig = uniqueBuilder[ColumnBuilderHelper.Config];

		expect(uniqueBuilderConfig.indexName).toBe("email_unique_idx");
		expect(uniqueBuilderConfig.isUniqueIndex).toBe(true);
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.UniqueIndex<uniqueBuilder>
		>().toEqualTypeOf<false>();
	});

	it("should configure primary key columns correctly", () => {
		const primaryBuilder = new TestColumnBuilder<"id", StringColumnState>(
			"id",
		).primary({ name: "id_primary_idx" });

		const primaryBuilderConfig = primaryBuilder[ColumnBuilderHelper.Config];

		type primaryBuilder = (typeof primaryBuilder)[ColumnBuilderHelper.State];

		expect(primaryBuilderConfig.indexName).toBe("id_primary_idx");
		expect(primaryBuilderConfig.isPrimaryKey).toBe(true);
		expect(primaryBuilderConfig.isUniqueIndex).toBe(true);
		expect(primaryBuilderConfig.isNullable).toBe(false);
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.PrimaryIndex<primaryBuilder>
		>().toEqualTypeOf<false>();
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder = new TestColumnBuilder<
			"readonly",
			StringColumnState
		>("readonly").readonly();
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper.State];
		const readonlyBuilderConfig = readonlyBuilder[ColumnBuilderHelper.Config];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.Readonly<readonlyBuilder>
		>().toEqualTypeOf<false>();

		const updateBuilder = new TestColumnBuilder<"updated", StringColumnState>(
			"updated",
		).update({ value: () => "next" });
		type updateBuilder = (typeof updateBuilder)[ColumnBuilderHelper.State];

		expect(updateBuilder[ColumnBuilderHelper.Config].updater).toBeInstanceOf(
			Function,
		);
		expectTypeOf<
			SharedColumnTypeUtil.CanBe.Update<updateBuilder>
		>().toEqualTypeOf<false>();
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder = new TestColumnBuilder<
			"validated",
			StringColumnState
		>("validated").validate((val) => val.length > 0);

		expect(
			validatedBuilder[ColumnBuilderHelper.Config].validator?.[0],
		).toBeInstanceOf(Function);
		expectTypeOf<
			(typeof validatedBuilder)[ColumnBuilderHelper.State]["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
	});

	it("should not allow repeat chaining for repeated builder calls", () => {
		const computedBuilder = new TestColumnBuilder().computed({
			compute: () => "",
		});

		expectToThrowDrizzlidbError(() => {
			const doubleComputed = computedBuilder.computed({
				compute: () => "",
			});
			expectTypeOf(doubleComputed).toBeString();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);

		const defaultBuilder = new TestColumnBuilder<"col", StringColumnState>(
			"col",
		).default({ value: "hello" });

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(defaultBuilder.default({ value: "hello" })).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const nullableBuilder = new TestColumnBuilder<
			"nullable",
			StringColumnState
		>("nullable").nullable();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(nullableBuilder.nullable()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const primaryBuilder = new TestColumnBuilder<"id", StringColumnState>(
			"id",
		).primary({ name: "id_primary_idx" });

		expectToThrowDrizzlidbError(
			() => expectTypeOf(primaryBuilder.primary()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const readonlyBuilder = new TestColumnBuilder<
			"readonly",
			StringColumnState
		>("readonly").readonly();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(readonlyBuilder.readonly()).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const updateBuilder = new TestColumnBuilder<"updated", StringColumnState>(
			"updated",
		).update({ value: () => "next" });

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(
					updateBuilder.update({ value: () => "next" }),
				).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);

		const uniqueBuilder = new TestColumnBuilder<"email", StringColumnState>(
			"email",
		).unique({ name: "email_unique_idx" });

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(
					uniqueBuilder.unique({ name: "email_unique_idx" }),
				).toBeString(),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<
			"nickname",
			StringColumnState
		>("nickname")
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)[ColumnBuilderHelper.State];
		const nullableColumn =
			nullableBuilder[ColumnBuilderHelper.Build]("nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder[ColumnBuilderHelper.Config].validator).toHaveLength(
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

		const defaultBuilder = new TestColumnBuilder<"status", StringColumnState>(
			"status",
		)
			.default({ value: "active" })
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper.State];
		const defaultColumn = defaultBuilder[ColumnBuilderHelper.Build]("status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder[ColumnBuilderHelper.Config].indexName).toBe(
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

		const readonlyBuilder = new TestColumnBuilder<
			"updated_at",
			StringColumnState
		>("updated_at")
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper.State];
		const readonlyColumn =
			readonlyBuilder[ColumnBuilderHelper.Build]("updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder[ColumnBuilderHelper.Config].indexName).toBe(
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
		const nullableBuilder = new TestColumnBuilder<
			"nickname",
			StringColumnState
		>("nickname")
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)[ColumnBuilderHelper.State];
		const nullableColumn =
			nullableBuilder[ColumnBuilderHelper.Build]("nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder[ColumnBuilderHelper.Config].validator).toHaveLength(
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

		const defaultBuilder = new TestColumnBuilder<"status", StringColumnState>(
			"status",
		)
			.default({ value: "active" })
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)[ColumnBuilderHelper.State];
		const defaultColumn = defaultBuilder[ColumnBuilderHelper.Build]("status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder[ColumnBuilderHelper.Config].indexName).toBe(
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

		const readonlyBuilder = new TestColumnBuilder<
			"updated_at",
			StringColumnState
		>("updated_at")
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)[ColumnBuilderHelper.State];
		const readonlyColumn =
			readonlyBuilder[ColumnBuilderHelper.Build]("updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder[ColumnBuilderHelper.Config].indexName).toBe(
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
	const makeBuilder = () => new TestColumnBuilder<string, StringColumnState>();

	const regularStringColumn = makeBuilder()[ColumnBuilderHelper.Build]("foo");
	type regularStringColumn = typeof regularStringColumn.$infer;

	const computedStringColumn = makeBuilder()
		.computed({ compute: () => "" })
		[ColumnBuilderHelper.Build]("foo");
	type computedStringColumn = typeof computedStringColumn.$infer;

	const defaultStringColumn = makeBuilder()
		.default({ value: "" })
		[ColumnBuilderHelper.Build]("foo");
	type defaultStringColumn = typeof defaultStringColumn.$infer;

	const nullableStringColumn = makeBuilder()
		.nullable()
		[ColumnBuilderHelper.Build]("foo");
	type nullableStringColumn = typeof nullableStringColumn.$infer;

	const primaryStringColumn = makeBuilder()
		.primary()
		[ColumnBuilderHelper.Build]("foo");
	type primaryStringColumn = typeof primaryStringColumn.$infer;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		[ColumnBuilderHelper.Build]("foo");
	type readonlyStringColumn = typeof readonlyStringColumn.$infer;

	const uniqueStringColumn = makeBuilder()
		.unique()
		[ColumnBuilderHelper.Build]("foo");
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
