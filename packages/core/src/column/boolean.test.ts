// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { boolean } from "./boolean";
import { createTableMock } from "./shared/test";

describe(boolean.name, () => {
	it("should preserve nullable boolean chains and built column surfaces", () => {
		const flagBuilder = boolean().nullable();
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn;

		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["$inferInsert"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["$inferSelect"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["$inferUpdate"]>().toEqualTypeOf<{
			flag?: boolean | null;
		}>();
	});

	it("should preserve default and readonly boolean chains and built column surfaces", () => {
		const flagBuilder = boolean().default(true).readonly();
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn;

		expect(flagBuilder["~cfg"].defaultVal).toStrictEqual({
			kind: "val",
			val: true,
		});
		expect(flagBuilder["~cfg"].isReadonly).toBe(true);
		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["$inferInsert"]>().toEqualTypeOf<{
			flag?: boolean;
		}>();
		expectTypeOf<flagColumn["$inferSelect"]>().toEqualTypeOf<{
			flag: boolean;
		}>();
		expectTypeOf<flagColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	it("should produce correct bare column surface", () => {
		const col = boolean()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Boolean);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = boolean().nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x: boolean | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: boolean | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: boolean | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = boolean()
				.nullable()
				.default(true)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: boolean | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: boolean | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: boolean | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = boolean().default(true)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: boolean }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: true });
		});

		it("should produce correct insert type with callback form", () => {
			const col = boolean()
				.default(() => true)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: boolean }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = boolean().readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = boolean().update(false)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: false });
		});

		it("should produce correct update type with callback form", () => {
			const col = boolean()
				.update(() => false)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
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
