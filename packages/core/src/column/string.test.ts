/** biome-ignore-all lint/complexity/noBannedTypes: <Type checking> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";
import { string } from "./string";

describe(string.name, () => {
	it("should have `.enum()` should narrow type and add validator", () => {
		const strBuilder = string()
			.primary({ name: "status_primary_idx" })
			.enum("a", "b");
		type strBuilder = (typeof strBuilder)["~state"];
		const strColumn = strBuilder["~build"](createTableMock(), "status");
		type strColumn = typeof strColumn.$infer;

		expect(strBuilder["~cfg"].validators?.[0]).toBeFunction();
		expectTypeOf<strBuilder["inputType"]>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strBuilder["outputType"]>().toEqualTypeOf<"a" | "b">();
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
		const insert = string().enum("draft", "published").generated("insert");
		const always = string().enum("draft", "published").generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](createTableMock(), "inserted_status");
		const alwaysColumn = always["~build"](createTableMock(), "updated_status");
		type insertColumn = typeof insertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expect(insertConfig.defaultVal).toBeDefined();
		expect(insertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeDefined();
		expect(alwaysConfig.updater).toBeDefined();
		expect(alwaysConfig.isGenerated).toBe("always");

		expectTypeOf<insert["insertMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<always["updateMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<insertColumn["insert"]>().toEqualTypeOf<
			Record<never, never>
		>();
		expectTypeOf<insertColumn["select"]>().toEqualTypeOf<{
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<insertColumn["update"]>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<
			Record<never, never>
		>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<
			Record<never, never>
		>();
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
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string }>();
		expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.String);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = string().nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: string | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = string()
				.nullable()
				.default("fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: string | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: string | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = string()
				.default("fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: "fallback" });
		});

		it("should produce correct insert type with callback form", () => {
			const col = string()
				.default(() => "fallback")
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = string().readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = string().update("override")["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: "override" });
		});

		it("should produce correct update type with callback form", () => {
			const col = string()
				.update(() => "override")
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = string()
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: string }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = string()
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: string }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: string }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: string }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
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
