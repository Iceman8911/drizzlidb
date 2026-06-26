import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { ArrayColumnBuilder } from "./array";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";
import { ColumnTypeEnum } from "@repo/shared/column";

describe(ArrayColumnBuilder.name, () => {
	it("should update types upon init with generics", () => {
		const arr1 = ArrayColumnBuilder<string>();
		type arr1 = (typeof arr1)["~state"];
		expectTypeOf<arr1["insertSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();
		expectTypeOf<arr1["selectSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();
		expectTypeOf<arr1["updateSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();

		type arr2Type = string | number | Date | bigint;
		const arr2 = ArrayColumnBuilder<arr2Type>();
		type arr2 = (typeof arr2)["~state"];
		expectTypeOf<arr2["insertSurface"]["valueType"]>().toEqualTypeOf<
			arr2Type[]
		>();
		expectTypeOf<arr2["selectSurface"]["valueType"]>().toEqualTypeOf<
			arr2Type[]
		>();
		expectTypeOf<arr2["updateSurface"]["valueType"]>().toEqualTypeOf<
			arr2Type[]
		>();
	});

	it("should update types with `.of()`", () => {
		const arr1 = ArrayColumnBuilder().of(String);
		type arr1 = (typeof arr1)["~state"];
		expectTypeOf<arr1["insertSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();
		expectTypeOf<arr1["selectSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();
		expectTypeOf<arr1["updateSurface"]["valueType"]>().toEqualTypeOf<
			string[]
		>();

		const arr2 = ArrayColumnBuilder().of(Number, Boolean);
		type arr2 = (typeof arr2)["~state"];
		type arr2Types = (number | boolean)[];
		expectTypeOf<
			arr2["insertSurface"]["valueType"]
		>().toEqualTypeOf<arr2Types>();
		expectTypeOf<
			arr2["selectSurface"]["valueType"]
		>().toEqualTypeOf<arr2Types>();
		expectTypeOf<
			arr2["updateSurface"]["valueType"]
		>().toEqualTypeOf<arr2Types>();

		const arr3 = ArrayColumnBuilder().of(Date, BigInt, Number, String);
		type arr3 = (typeof arr3)["~state"];
		type arr3Types = (string | number | Date | bigint)[];
		expectTypeOf<
			arr3["insertSurface"]["valueType"]
		>().toEqualTypeOf<arr3Types>();
		expectTypeOf<
			arr3["selectSurface"]["valueType"]
		>().toEqualTypeOf<arr3Types>();
		expectTypeOf<
			arr3["updateSurface"]["valueType"]
		>().toEqualTypeOf<arr3Types>();

		const arr4 = ArrayColumnBuilder().of(Boolean, BigInt, Number, String, Date);
		type arr4 = (typeof arr4)["~state"];
		type arr4Types = (string | number | boolean | bigint | Date)[];
		expectTypeOf<
			arr4["insertSurface"]["valueType"]
		>().toEqualTypeOf<arr4Types>();
		expectTypeOf<
			arr4["selectSurface"]["valueType"]
		>().toEqualTypeOf<arr4Types>();
		expectTypeOf<
			arr4["updateSurface"]["valueType"]
		>().toEqualTypeOf<arr4Types>();
	});

	it("should update types and config with `.multiEntry()`", () => {
		const arr1 = ArrayColumnBuilder()
			.of(String, Number)
			.multiEntry({ name: "tags_multientry_idx" });
		type arr1 = (typeof arr1)["~state"];
		const tagsColumn = arr1["~build"](createTableMock(), "tags");
		type tagsColumn = typeof tagsColumn.$infer;

		expect(arr1["~cfg"].idxs?.[0]).toStrictEqual({
			name: "tags_multientry_idx",
			type: ColumnIndexTypeEnum.MultiEntry,
		});
		expectTypeOf<arr1["insertSurface"]["valueType"]>().toEqualTypeOf<
			(string | number)[]
		>();
		expectTypeOf<arr1["selectSurface"]["valueType"]>().toEqualTypeOf<
			(string | number)[]
		>();
		expectTypeOf<arr1["updateSurface"]["valueType"]>().toEqualTypeOf<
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
			() =>
				ArrayColumnBuilder()
					.unique({ type: ColumnTypeEnum.Number })
					.multiEntry(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		expectToThrowDrizzlidbError(
			() =>
				ArrayColumnBuilder()
					.multiEntry()
					.unique({ type: ColumnTypeEnum.Number }),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should not allow `.multiEntry()` to be called twice", () => {
		expectToThrowDrizzlidbError(
			() => ArrayColumnBuilder().multiEntry().multiEntry({}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should not allow `.unique()` to be called twice", () => {
		expectToThrowDrizzlidbError(
			() =>
				ArrayColumnBuilder()
					.unique({ type: ColumnTypeEnum.Number })
					.unique({ type: ColumnTypeEnum.Number }),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should reject `index()` on a multientry builder", () => {
		expectToThrowDrizzlidbError(
			() => ArrayColumnBuilder().of(Number).multiEntry().index({}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	describe("`length` key path", () => {
		it("should create a regular index with `path: 'length'`", () => {
			const builder = ArrayColumnBuilder()
				.of(Number)
				.index({
					name: "tags_length_idx",
					path: "length",
					type: [ColumnTypeEnum.Number],
				});

			expect(builder["~cfg"].idxs?.[0]).toStrictEqual({
				name: "tags_length_idx",
				path: "length",
				type: ColumnIndexTypeEnum.Index,
			});
		});

		it("should create a unique index with `path: 'length'`", () => {
			const builder = ArrayColumnBuilder()
				.of(String)
				.unique({
					name: "tags_length_unique_idx",
					path: "length",
					type: [ColumnTypeEnum.Number],
				});

			expect(builder["~cfg"].idxs?.[0]).toStrictEqual({
				name: "tags_length_unique_idx",
				path: "length",
				type: ColumnIndexTypeEnum.Unique,
			});
		});

		it("should default the index name to include `length` when path is set", () => {
			const builder = ArrayColumnBuilder()
				.of(Number)
				.index({ path: "length", type: [ColumnTypeEnum.Number] });
			expect(builder["~cfg"].idxs?.[0].name).toMatch(/_length_regular_idx$/);
			expect(builder["~cfg"].idxs?.[0].path).toBe("length");
		});

		it("should default the unique index name to include `length` when path is set", () => {
			const builder = ArrayColumnBuilder()
				.of(String)
				.unique({ path: "length", type: [ColumnTypeEnum.Number] });
			expect(builder["~cfg"].idxs?.[0].name).toMatch(/_length_unique_idx$/);
			expect(builder["~cfg"].idxs?.[0].path).toBe("length");
		});

		it("should reject creating a regular and unique index on the same `length` path", () => {
			// Same path is a global conflict regardless of index type
			expectToThrowDrizzlidbError(
				() =>
					ArrayColumnBuilder()
						.of(Number)
						.index({
							name: "len_idx",
							path: "length",
							type: ColumnTypeEnum.Number,
						})
						.unique({
							name: "len_unique_idx",
							path: "length",
							type: ColumnTypeEnum.Number,
						}),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should allow a regular index on `length` alongside an unnamed default index", () => {
			const builder = ArrayColumnBuilder()
				.of(Number)
				.index({ path: "length", type: [ColumnTypeEnum.Number] })
				.unique({ type: ColumnTypeEnum.Number });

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
					ArrayColumnBuilder()
						.of(Number)
						.index({ path: "length", type: [ColumnTypeEnum.Number] })
						.index({ path: "length", type: [ColumnTypeEnum.Number] }),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should reject creating the same path-based unique index twice", () => {
			expectToThrowDrizzlidbError(
				() =>
					ArrayColumnBuilder()
						.of(String)
						.unique({ path: "length", type: [ColumnTypeEnum.Number] })
						.unique({ path: "length", type: [ColumnTypeEnum.Number] }),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
