import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";
import { StringColumnBuilder } from "./string";

describe(StringColumnBuilder.name, () => {
	it("should have `.enum()` should narrow type and add validator", () => {
		const strBuilder = StringColumnBuilder()
			.primary({ name: "status_primary_idx" })
			.enum(["a", "b"]);
		type strBuilder = (typeof strBuilder)[ColumnBuilderHelper.State];
		const strColumn = strBuilder[ColumnBuilderHelper.Build](
			createTableMock(),
			"status",
		);
		type strColumn = typeof strColumn.$infer;

		expect(
			strBuilder[ColumnBuilderHelper.Config].validator?.[0],
		).toBeFunction();
		expectTypeOf<strBuilder["insertSurface"]["valueType"]>().toEqualTypeOf<
			"a" | "b"
		>();
		expectTypeOf<strBuilder["selectSurface"]["valueType"]>().toEqualTypeOf<
			"a" | "b"
		>();
		expectTypeOf<strBuilder["updateSurface"]["valueType"]>().toEqualTypeOf<
			"a" | "b"
		>();
		expectTypeOf<strColumn["insert"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["select"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["update"]>().toEqualTypeOf<{
			status?: "a" | "b";
		}>();
	});

	it("should allow generated string columns and preserve generated state", () => {
		const insert = StringColumnBuilder()
			.enum(["draft", "published"])
			.generated("insert");
		const always = StringColumnBuilder()
			.enum(["draft", "published"])
			.generated("always");

		type insert = (typeof insert)[ColumnBuilderHelper.State];
		type always = (typeof always)[ColumnBuilderHelper.State];

		const insertConfig = insert[ColumnBuilderHelper.Config];
		const alwaysConfig = always[ColumnBuilderHelper.Config];
		const insertColumn = insert[ColumnBuilderHelper.Build](
			createTableMock(),
			"inserted_status",
		);
		const alwaysColumn = always[ColumnBuilderHelper.Build](
			createTableMock(),
			"updated_status",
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
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<insertColumn["update"]>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should type-level reject generated after a default value", () => {
		expectToThrowDrizzlidbError(() => {
			const GeneratedAfterDefault = StringColumnBuilder()
				.default({ value: "1" })
				.generated("insert");

			expectTypeOf(GeneratedAfterDefault).not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(() => {
			const GeneratedAfterUpdate = StringColumnBuilder()
				.update({ value: "1" })
				.generated("always");

			expectTypeOf<typeof GeneratedAfterUpdate>().not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});
});
