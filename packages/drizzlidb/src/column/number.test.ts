// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import { NumberColumnBuilder } from "./number";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
} from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";

describe(NumberColumnBuilder.name, () => {
	it("should preserve the builder name and default number config", () => {
		const namedBuilder = NumberColumnBuilder();

		const namedColumn = namedBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"count",
		);

		expect(namedColumn.name).toBe("count");
		expect(!!namedBuilder[ColumnBuilderHelper_Config].isAutoIncrementing).toBe(
			false,
		);
		expectTypeOf<
			(typeof namedBuilder)[ColumnBuilderHelper_State]["insertSurface"]["valueType"] &
				(typeof namedBuilder)[ColumnBuilderHelper_State]["selectSurface"]["valueType"] &
				(typeof namedBuilder)[ColumnBuilderHelper_State]["updateSurface"]["valueType"]
		>().toEqualTypeOf<number>();
		expectTypeOf<
			(typeof namedBuilder)[ColumnBuilderHelper_State]["isAutoIncrementing"]
		>().toEqualTypeOf<false>();
	});

	it("should allow primary keys to auto increment", () => {
		const autoIncrementBuilder = NumberColumnBuilder()
			.primary({ name: "id_primary_idx" })
			.autoIncrement();
		type autoIncrementBuilder =
			(typeof autoIncrementBuilder)[ColumnBuilderHelper_State];
		const config = autoIncrementBuilder[ColumnBuilderHelper_Config];
		const autoIncrementColumn = autoIncrementBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"id",
		);
		type autoIncrementColumn = typeof autoIncrementColumn.$infer;

		expect(config.isPrimaryKey).toBe(true);
		expect(config.isAutoIncrementing).toBe(true);
		expect(!!config.isNullable).toBe(false);

		expectTypeOf<
			autoIncrementBuilder["indexMeta"]["isPrimaryKey"]
		>().toEqualTypeOf<true>();
		expectTypeOf<
			autoIncrementBuilder["isAutoIncrementing"]
		>().toEqualTypeOf<true>();
		expectTypeOf<autoIncrementColumn["insert"]>().toEqualTypeOf<{
			id?: number | undefined;
		}>();
		expectTypeOf<autoIncrementColumn["select"]>().toEqualTypeOf<{
			id: number;
		}>();
		expectTypeOf<autoIncrementColumn["update"]>().toEqualTypeOf<{
			id?: number;
		}>();
	});

	it("should allow generated number columns and preserve generated state", () => {
		const insert = NumberColumnBuilder()
			.primary({ name: "inserted_id_primary_idx" })
			.generated("insert");
		const always = NumberColumnBuilder()
			.primary({ name: "updated_id_primary_idx" })
			.generated("always");

		type insert = (typeof insert)[ColumnBuilderHelper_State];
		type always = (typeof always)[ColumnBuilderHelper_State];

		const insertConfig = insert[ColumnBuilderHelper_Config];
		const alwaysConfig = always[ColumnBuilderHelper_Config];
		const insertColumn = insert[ColumnBuilderHelper_Build](
			createTableMock(),
			"inserted_id",
		);
		const alwaysColumn = always[ColumnBuilderHelper_Build](
			createTableMock(),
			"updated_id",
		);
		type insertColumn = typeof insertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expect(insertConfig.defaultVal).toBeFunction();
		expect(insertConfig.generated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeFunction();
		expect(alwaysConfig.updater).toBeFunction();
		expect(alwaysConfig.generated).toBe("always");

		expectTypeOf<insert["generated"]>().toEqualTypeOf<"insert">();
		expectTypeOf<always["generated"]>().toEqualTypeOf<"always">();
		expectTypeOf<insertColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<insertColumn["select"]>().toEqualTypeOf<{
			inserted_id: number;
		}>();
		expectTypeOf<insertColumn["update"]>().toEqualTypeOf<{
			inserted_id?: number;
		}>();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_id: number;
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should type-level reject generated after a default value", () => {
		expectToThrowDrizzlidbError(() => {
			const GeneratedAfterDefault = NumberColumnBuilder()
				.default({ value: 1 })
				.generated("insert");

			expectTypeOf(GeneratedAfterDefault).not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(() => {
			const GeneratedAfterUpdate = NumberColumnBuilder()
				.update({ value: 1 })
				.generated("always");

			expectTypeOf<typeof GeneratedAfterUpdate>().not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should reject autoIncrement for non-primary number columns", () => {
		const builder = NumberColumnBuilder();

		expectToThrowDrizzlidbError(() => {
			builder.autoIncrement();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should reject multiple autoIncrement calls on the same builder", () => {
		const builder = NumberColumnBuilder().primary({});

		const first = builder.autoIncrement();

		expect(first[ColumnBuilderHelper_Config].isAutoIncrementing).toBe(true);
		expectToThrowDrizzlidbError(() => {
			first.autoIncrement();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});
});
