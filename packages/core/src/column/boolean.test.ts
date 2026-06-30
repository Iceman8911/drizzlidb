// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { boolean } from "./boolean";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";

describe(boolean.name, () => {
	it("should preserve nullable boolean chains and built column surfaces", () => {
		const flagBuilder = boolean().nullable().index({ name: "flag_idx" });
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].idxs?.[0]?.name).toBe("flag_idx");
		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["insert"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["select"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["update"]>().toEqualTypeOf<{
			flag?: boolean | null;
		}>();
	});

	it("should preserve default and readonly boolean chains and built column surfaces", () => {
		const flagBuilder = boolean().default(true).readonly();
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].defaultVal).toStrictEqual({
			kind: "val",
			val: true,
		});
		expect(flagBuilder["~cfg"].isReadonly).toBe(true);
		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["insert"]>().toEqualTypeOf<{
			flag?: boolean;
		}>();
		expectTypeOf<flagColumn["select"]>().toEqualTypeOf<{
			flag: boolean;
		}>();
		expectTypeOf<flagColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should produce correct bare column surface", () => {
		const col = boolean()["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: boolean }>();
		expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.Boolean);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = boolean().nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: boolean | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: boolean | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = boolean()
				.nullable()
				.default(true)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: boolean | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: boolean | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = boolean().default(true)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: true });
		});

		it("should produce correct insert type with callback form", () => {
			const col = boolean()
				.default(() => true)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = boolean().readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = boolean().update(false)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: false });
		});

		it("should produce correct update type with callback form", () => {
			const col = boolean()
				.update(() => false)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = boolean()
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: boolean }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = boolean()
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: boolean }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: boolean }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: boolean }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => boolean().update(false).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
