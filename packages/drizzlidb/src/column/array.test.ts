import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import { ArrayColumnBuilder } from "./array";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
} from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";

describe(ArrayColumnBuilder.name, () => {
	it("should update types upon init with generics", () => {
		const arr1 = ArrayColumnBuilder<string>();
		type arr1 = (typeof arr1)[ColumnBuilderHelper_State];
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
		type arr2 = (typeof arr2)[ColumnBuilderHelper_State];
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
		type arr1 = (typeof arr1)[ColumnBuilderHelper_State];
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
		type arr2 = (typeof arr2)[ColumnBuilderHelper_State];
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
		type arr3 = (typeof arr3)[ColumnBuilderHelper_State];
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
		type arr4 = (typeof arr4)[ColumnBuilderHelper_State];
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
			.multiEntry({ name: "tags_multi_entry_idx" });
		type arr1 = (typeof arr1)[ColumnBuilderHelper_State];
		const tagsColumn = arr1[ColumnBuilderHelper_Build](
			createTableMock(),
			"tags",
		);
		type tagsColumn = typeof tagsColumn.$infer;

		expect(arr1[ColumnBuilderHelper_Config].isMultiEntryIndex).toBe(true);
		expect(arr1[ColumnBuilderHelper_Config].indexName).toBe(
			"tags_multi_entry_idx",
		);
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
		expectToThrowDrizzlidbError(() => {
			const arr1 = ArrayColumnBuilder().unique().multiEntry({});
			expectTypeOf(arr1).toBeString();
			expectTypeOf(arr1).not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);

		expectToThrowDrizzlidbError(() => {
			const arr2 = ArrayColumnBuilder().multiEntry({}).unique();
			expectTypeOf(arr2).toBeString();
			expectTypeOf(arr2).not.toBeObject();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should not allow `.multiEntry()` to be called twice", () => {
		const arr = ArrayColumnBuilder().multiEntry({});

		expectTypeOf<ReturnType<(typeof arr)["multiEntry"]>>().toBeString();
		expectToThrowDrizzlidbError(
			() => arr.multiEntry({}),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);
	});

	it("should not allow `.unique()` to be called twice", () => {
		const arr = ArrayColumnBuilder().unique({ name: "duplicate_idx" });

		expectTypeOf<ReturnType<(typeof arr)["unique"]>>().toBeString();
		expectToThrowDrizzlidbError(
			() => arr.unique({ name: "duplicate_idx" }),
			DrizzlidbErrorCodeEnum.SchemaInvalid,
		);
	});
});
