import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { ArrayColumn, array } from "./array";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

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

		const multiArr = array<string | number | Date>();
		type multiArr = (typeof multiArr)["~state"];
		expectTypeOf<
			multiArr["inputType"] & multiArr["outputType"]
		>().toEqualTypeOf<(string | number | Date)[]>();
	});

	it("should produce correct bare column surface", () => {
		const col = array<string>()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: string[];
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: string[];
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: string[];
		}>();
	});
});

describe(ArrayColumn.name, () => {
	it("should return valid column with key path for length", () => {
		const col = array<string>()["~build"](mockTable, "x");
		const kp = col.keyPath("length");
		expect(kp.column).toBe(col);
		expect(kp.keyPath).toBe("length");
	});

	it("should preserve the concrete column and literal keyPath types", () => {
		const col = array<string>()["~build"](mockTable, "x");

		const kp = col.keyPath("length");
		expectTypeOf<typeof kp.column>().toExtend<typeof col>();
		expectTypeOf<typeof kp.keyPath>().toEqualTypeOf<"length">();

		const { column, keyPath } = kp;
		expectTypeOf(column).toEqualTypeOf(col);
		expectTypeOf(keyPath).toEqualTypeOf<"length">();
	});
});

describe(`${ArrayColumn.name} ~check`, () => {
	it("accepts arrays of adapter-valid keys", () => {
		const arr = [1, 2, 3];
		expect(array()["~build"](mockTable, "tags")["~onInsert"](arr)).toBe(arr);
	});

	it("rejects non-arrays with the type tag", () => {
		const err = expectToThrowDrizzlidbError(
			() => array()["~build"](mockTable, "tags")["~onInsert"]("foo"),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
		expect(err.message).toContain("String");
	});

	it("rejects arrays with non-adapter-valid elements (within the check cap)", () => {
		expectToThrowDrizzlidbError(
			() =>
				array()
					["~build"](mockTable, "tags")
					["~onInsert"]([1, { nope: true }, 3]),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("skips elements beyond default maxCheck (16)", () => {
		const arr = Array.from({ length: 21 }, (_, i) => i);
		// Place invalid value at index 20, past the cap, so it's trusted.
		arr[20] = { invalid: true } as never;
		expect(array()["~build"](mockTable, "tags")["~onInsert"](arr)).toBe(arr);
	});

	it("respects a custom maxCheck via array() config", () => {
		const col = array({ maxCheck: 2 })["~build"](mockTable, "tags");
		// indexes 0,1 valid; index 2 invalid but unchecked.
		const arr = [1, 2, { bad: true }, { bad: true }];
		expect(col["~onInsert"](arr)).toBe(arr);

		// When the bad element is within the cap, it fails.
		expectToThrowDrizzlidbError(
			() => col["~onInsert"]([1, { bad: true }]),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should have Array discriminant on built column", () => {
		const col = array()["~build"](mockTable, "tags");
		expect(col["~type"]).toBe(ColumnTypeEnum.Array);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Array
		>();
	});
});
