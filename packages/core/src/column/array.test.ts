// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { array } from "./array";
import { ColumnBuilder } from "./base";

describe(array.name, () => {
	it("should infer the right type from generics", () => {
		const stringArr = array<string>();
		type stringArr = (typeof stringArr)["~state"];
		expectTypeOf<
			stringArr["inputType"] & stringArr["outputType"]
		>().toEqualTypeOf<string[]>();

		const numberArr = array<number>();
		type numberArr = (typeof numberArr)["~state"];
		expectTypeOf<
			numberArr["inputType"] & numberArr["outputType"]
		>().toEqualTypeOf<number[]>();
	});

	it("should produce correct bare column surface", () => {
		const col = array<string>()["~build"]("table", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = array(ColumnTypeEnum.String)
				.default(["a"])
				["~build"]("mock", "x");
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
				["~build"]("mock", "x");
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
				["~build"]("mock", "x");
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
				["~build"]("mock", "x");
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
				["~build"]("mock", "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});
});
