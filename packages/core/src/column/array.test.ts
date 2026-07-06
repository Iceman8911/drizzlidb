// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { array } from "./array";
import { ColumnBuilder } from "./base";
import { createTableMock } from "./shared/test";

describe(array.name, () => {
	it("should infer types from a single nested type", () => {
		const arr1 = array(ColumnTypeEnum.String);
		type arr1 = (typeof arr1)["~state"];
		expectTypeOf<arr1["inputType"] & arr1["outputType"]>().toEqualTypeOf<
			string[]
		>();
	});

	it("should infer types from a union of nested types", () => {
		const arr2 = array(ColumnTypeEnum.Number, ColumnTypeEnum.Boolean);
		type arr2 = (typeof arr2)["~state"];
		expectTypeOf<arr2["inputType"] & arr2["outputType"]>().toEqualTypeOf<
			(number | boolean)[]
		>();

		const arr3 = array(
			ColumnTypeEnum.Date,
			ColumnTypeEnum.Bigint,
			ColumnTypeEnum.Number,
			ColumnTypeEnum.String,
		);
		type arr3 = (typeof arr3)["~state"];
		expectTypeOf<arr3["inputType"] & arr3["outputType"]>().toEqualTypeOf<
			(Date | bigint | number | string)[]
		>();
	});

	it("should produce correct bare column surface", () => {
		const col = array(ColumnTypeEnum.String)["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = array(ColumnTypeEnum.String)
				.default(["a"])
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: string[] }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = array(ColumnTypeEnum.String)
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x: string[] | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: string[] | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: string[] | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = array(ColumnTypeEnum.String)
				.nullable()
				.default(["a"])
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: string[] | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: string[] | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: string[] | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = array(ColumnTypeEnum.String)
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = array(ColumnTypeEnum.String)
				.update(["b"])
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});
});
