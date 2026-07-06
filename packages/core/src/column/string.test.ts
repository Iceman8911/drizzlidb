// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { createTableMock } from "./shared/test";
import { StringColumnBuilder, string } from "./string";

describe(string.name, () => {
	it("should have `.enum()` narrow type and add validator", () => {
		const strBuilder = string().enum("a", "b");
		type strBuilder = (typeof strBuilder)["~state"];
		const strColumn = strBuilder["~build"](createTableMock(), "status");
		type strColumn = typeof strColumn;

		expect(strBuilder["~cfg"].validators?.[0]).toBeFunction();
		expectTypeOf<strBuilder["inputType"]>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strBuilder["outputType"]>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strColumn["$inferInsert"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["$inferSelect"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["$inferUpdate"]>().toEqualTypeOf<{
			status?: "a" | "b";
		}>();
	});

	it("should allow generated string columns and preserve generated state", () => {
		const insert = string().enum("draft", "published").generated("insert");
		const always = string().enum("draft", "published").generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](createTableMock(), "inserted_status");
		const alwaysColumn = always["~build"](createTableMock(), "updated_status");
		type insertColumn = typeof insertColumn;
		type alwaysColumn = typeof alwaysColumn;

		expect(insertConfig.defaultVal).toBeDefined();
		expect(insertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeDefined();
		expect(alwaysConfig.updater).toBeDefined();
		expect(alwaysConfig.isGenerated).toBe("always");

		expectTypeOf<insert["insertMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<always["updateMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<insertColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<insertColumn["$inferSelect"]>().toEqualTypeOf<{
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<insertColumn["$inferUpdate"]>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	it("should type-level reject generated after a default value", () => {
		expectToThrowDrizzlidbError(
			() => string().default("1").generated("insert"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(
			() => string().update("1").generated("always"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should produce correct bare column surface", () => {
		const col = string()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.String);
	});

	describe(StringColumnBuilder.prototype.enum.name, () => {
		it("should narrow type and add a validator that accepts enum values", () => {
			const builder = string().enum("a", "b");
			const validate = builder["~cfg"].validators?.[0];

			expect(validate).toBeTypeOf("function");
			expect(validate?.("a")).toBe(true);
			expect(validate?.("b")).toBe(true);
			expect(validate?.("c")).not.toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = string().nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: string | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = string()
				.nullable()
				.default("fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: string | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: string | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = string()
				.default("fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: string }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: "fallback" });
		});

		it("should produce correct insert type with callback form", () => {
			const col = string()
				.default(() => "fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: string }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = string().readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = string().update("override")["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: "override" });
		});

		it("should produce correct update type with callback form", () => {
			const col = string()
				.update(() => "override")
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => string().update("override").readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
