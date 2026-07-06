// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { number } from "./number";
import { createTableMock } from "./shared/test";

describe(number.name, () => {
	it("should preserve the builder name and default number config", () => {
		const namedBuilder = number();

		const namedColumn = namedBuilder["~build"](createTableMock(), "count");

		expect(namedColumn.name).toBe("count");
		expectTypeOf<
			(typeof namedBuilder)["~state"]["inputType"] &
				(typeof namedBuilder)["~state"]["outputType"]
		>().toEqualTypeOf<number>();
	});

	it("should allow generated number columns and preserve generated state", () => {
		const insert = number().generated("insert");
		const always = number().generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](createTableMock(), "inserted_id");
		const alwaysColumn = always["~build"](createTableMock(), "updated_id");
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
			inserted_id: number;
		}>();
		expectTypeOf<insertColumn["$inferUpdate"]>().toEqualTypeOf<{
			inserted_id?: number;
		}>();
		expectTypeOf<alwaysColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_id: number;
		}>();
		expectTypeOf<alwaysColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	it("should reject generated after a default value", () => {
		expectToThrowDrizzlidbError(
			() => number().default(1).generated("insert"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(
			() => number().update(1).generated("always"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should produce correct bare column surface", () => {
		const col = number()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Number);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = number().nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: number | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = number()
				.nullable()
				.default(42)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: number | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: number | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = number().default(42)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: number }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: 42 });
		});

		it("should produce correct insert type with callback form", () => {
			const col = number()
				.default(() => 42)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: number }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = number().readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = number().update(99)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: 99 });
		});

		it("should produce correct update type with callback form", () => {
			const col = number()
				.update(() => 99)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => number().update(99).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
