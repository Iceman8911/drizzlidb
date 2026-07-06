// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { DateColumnBuilder, date } from "./date";
import { createTableMock } from "./shared/test";

describe(date.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = date().defaultNow();
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"](
			createTableMock(),
			"created",
		);
		type createdColumn = typeof createdColumn;

		expect(createdBuilder["~cfg"].defaultVal).toBeDefined();
		expectTypeOf<
			createdBuilder["inputType"] & createdBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<createdColumn["$inferInsert"]>().toEqualTypeOf<{
			created?: Date;
		}>();
		expectTypeOf<createdColumn["$inferSelect"]>().toEqualTypeOf<{
			created: Date;
		}>();
		expectTypeOf<createdColumn["$inferUpdate"]>().toEqualTypeOf<{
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
		type updatedColumn = typeof updatedColumn;

		expect(updatedBuilder["~cfg"].updater).toBeDefined();
		expectTypeOf<
			updatedBuilder["inputType"] & updatedBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<updatedColumn["$inferInsert"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["$inferSelect"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["$inferUpdate"]>().toEqualTypeOf<{
			updated?: Date;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = date()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Date);
	});

	describe(DateColumnBuilder.prototype.defaultNow.name, () => {
		it("should produce correct insert type with current date default", () => {
			const col = date().defaultNow()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Date }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(DateColumnBuilder.prototype.updateNow.name, () => {
		it("should produce correct update type with current date updater", () => {
			const col = date().updateNow()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = date().nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Date | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = date()
				.nullable()
				.default(new Date())
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Date | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Date | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with generic value form", () => {
			const col = date().default(new Date())["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Date }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = date().readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with generic value form", () => {
			const col = date().update(new Date())["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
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
