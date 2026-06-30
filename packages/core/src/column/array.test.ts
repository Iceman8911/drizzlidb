import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { array } from "./array";
import { ColumnBuilder } from "./base";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";

describe(array.name, () => {
	it("should update types with `.of()`", () => {
		const arr1 = array(ColumnTypeEnum.String);
		type arr1 = (typeof arr1)["~state"];
		expectTypeOf<arr1["inputType"] & arr1["outputType"]>().toEqualTypeOf<
			string[]
		>();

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

		const arr4 = array(
			ColumnTypeEnum.Boolean,
			ColumnTypeEnum.Bigint,
			ColumnTypeEnum.Number,
			ColumnTypeEnum.String,
			ColumnTypeEnum.Date,
		);
		type arr4 = (typeof arr4)["~state"];
		expectTypeOf<arr4["inputType"] & arr4["outputType"]>().toEqualTypeOf<
			(boolean | bigint | number | string | Date)[]
		>();
	});

	it("should update types and config with `.multiEntry()`", () => {
		const arr1 = array(ColumnTypeEnum.String, ColumnTypeEnum.Number).multiEntry(
			{ name: "tags_multientry_idx" },
		);
		type arr1 = (typeof arr1)["~state"];
		const tagsColumn = arr1["~build"](createTableMock(), "tags");
		type tagsColumn = typeof tagsColumn.$infer;

		expect(arr1["~cfg"].idxs?.[0]).toStrictEqual({
			name: "tags_multientry_idx",
			type: ColumnIndexTypeEnum.MultiEntry,
		});
		expectTypeOf<arr1["inputType"] & arr1["outputType"]>().toEqualTypeOf<
			(string | number)[]
		>();

		expectTypeOf<tagsColumn["insert"]>().toEqualTypeOf<{
			tags: (string | number)[];
		}>();
		expectTypeOf<tagsColumn["select"]>().toEqualTypeOf<{
			tags: (string | number)[];
		}>();
		expectTypeOf<tagsColumn["update"]>().toEqualTypeOf<{
			tags?: (string | number)[];
		}>();
	});

	it("should be incompatible with the combination of `.unique()` and `.multiEntry()`", () => {
		expectToThrowDrizzlidbError(
			() => array(ColumnTypeEnum.Number).unique().multiEntry(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		expectToThrowDrizzlidbError(
			() => array(ColumnTypeEnum.Number).multiEntry().unique(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should not allow `.multiEntry()` to be called twice", () => {
		expectToThrowDrizzlidbError(
			() => array(ColumnTypeEnum.Number).multiEntry().multiEntry(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should not allow `.unique()` to be called twice", () => {
		expectToThrowDrizzlidbError(
			() => array(ColumnTypeEnum.Number).unique().unique(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should reject `index()` on a multientry builder", () => {
		expectToThrowDrizzlidbError(
			() => array(ColumnTypeEnum.Number).multiEntry().index(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	describe("`length` key path", () => {
		it("should create a regular index with `path: 'length'`", () => {
			const builder = array(ColumnTypeEnum.Number).index({
				name: "tags_length_idx",
				path: "length",
			});

			expect(builder["~cfg"].idxs?.[0]).toStrictEqual({
				name: "tags_length_idx",
				path: "length",
				type: ColumnIndexTypeEnum.Index,
			});
		});

		it("should create a unique index with `path: 'length'`", () => {
			const builder = array(ColumnTypeEnum.Number).unique({
				name: "tags_length_unique_idx",
				path: "length",
			});

			expect(builder["~cfg"].idxs?.[0]).toStrictEqual({
				name: "tags_length_unique_idx",
				path: "length",
				type: ColumnIndexTypeEnum.Unique,
			});
		});

		it("should default the index name to include `length` when path is set", () => {
			const builder = array(ColumnTypeEnum.Number).index({ path: "length" });

			expect(builder["~cfg"].idxs?.[0]?.name).toMatch(/_length_regular_idx$/);
			expect(builder["~cfg"].idxs?.[0]?.path).toBe("length");
		});

		it("should default the unique index name to include `length` when path is set", () => {
			const builder = array(ColumnTypeEnum.String).unique({ path: "length" });
			expect(builder["~cfg"].idxs?.[0]?.name).toMatch(/_length_unique_idx$/);
			expect(builder["~cfg"].idxs?.[0]?.path).toBe("length");
		});

		it("should reject creating a regular and unique index on the same `length` path", () => {
			// Same path is a global conflict regardless of index type
			expectToThrowDrizzlidbError(
				() =>
					array(ColumnTypeEnum.Number)
						.index({
							name: "len_idx",
							path: "length",
						})
						.unique({
							name: "len_unique_idx",
							path: "length",
						}),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should allow a regular index on `length` alongside an unnamed default unique index", () => {
			const builder = array(ColumnTypeEnum.Number)
				.index({ path: "length" })
				.unique();

			expect(builder["~cfg"].idxs).toHaveLength(2);
			expect(builder["~cfg"].idxs?.[0]).toMatchObject({
				path: "length",
				type: ColumnIndexTypeEnum.Index,
			});
			expect(builder["~cfg"].idxs?.[1]).toMatchObject({
				type: ColumnIndexTypeEnum.Unique,
			});
		});

		it("should reject creating the same path-based index twice", () => {
			expectToThrowDrizzlidbError(
				() =>
					array(ColumnTypeEnum.Number)
						.index({ path: "length" })
						.index({ path: "length" }),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should reject creating the same path-based unique index twice", () => {
			expectToThrowDrizzlidbError(
				() =>
					array(ColumnTypeEnum.Number)
						.unique({ path: "length" })
						.unique({ path: "length" }),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	it("should produce correct bare column surface", () => {
		const col = array(ColumnTypeEnum.String)["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string[] }>();
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = array(ColumnTypeEnum.String)
				.default(["a"])
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: string[] }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string[] }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = array(ColumnTypeEnum.String)
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string[] | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: string[] | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = array(ColumnTypeEnum.String)
				.nullable()
				.default(["a"])
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: string[] | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: string[] | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = array(ColumnTypeEnum.String)
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = array(ColumnTypeEnum.String)
				.update(["b"])
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: string[] }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: string[] }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct config", () => {
			const col = array(ColumnTypeEnum.String)
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: string[] }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: string[] }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: string[] }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});
});
