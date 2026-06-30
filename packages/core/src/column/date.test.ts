// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { date } from "./date";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";

describe(date.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = date().defaultNow().index({ name: "created_idx" });
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"](
			createTableMock(),
			"created",
		);
		type createdColumn = typeof createdColumn.$infer;

		expect(createdBuilder["~cfg"].defaultVal).toBeDefined();
		expect(createdBuilder["~cfg"].idxs?.[0]?.name).toBe("created_idx");
		expectTypeOf<
			createdBuilder["inputType"] & createdBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<createdColumn["insert"]>().toEqualTypeOf<{
			created?: Date;
		}>();
		expectTypeOf<createdColumn["select"]>().toEqualTypeOf<{
			created: Date;
		}>();
		expectTypeOf<createdColumn["update"]>().toEqualTypeOf<{
			created?: Date;
		}>();
	});

	it("should support chained `.updateNow()` builders and built columns", () => {
		const updatedBuilder = date().updateNow();
		type updatedBuilder = (typeof updatedBuilder)["~state"];
		const updatedColumn = updatedBuilder["~build"](
			createTableMock(),
			"updated",
		);
		type updatedColumn = typeof updatedColumn.$infer;

		expect(updatedBuilder["~cfg"].updater).toBeDefined();
		expectTypeOf<
			updatedBuilder["inputType"] & updatedBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<updatedColumn["insert"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["select"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["update"]>().toEqualTypeOf<{
			updated?: Date;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = date()["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Date }>();
		expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.Date);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = date().nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: Date | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = date()
				.nullable()
				.default(new Date())
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: Date | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: Date | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with generic value form", () => {
			const col = date().default(new Date())["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: Date }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = date().readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with generic value form", () => {
			const col = date().update(new Date())["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = date()
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: Date }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: Date }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: Date }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = date()
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: Date }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: Date }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: Date }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => date().update(new Date()).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
