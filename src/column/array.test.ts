import { describe, expect, expectTypeOf, it } from "bun:test";
import { ArrayColumn, array } from "./array";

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
		const col = array<string>()["~build"]("table", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string[] }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string[] }>();
	});
});

describe(ArrayColumn.name, () => {
	it("should return valid column with key path for length", () => {
		const col = array<string>()["~build"]("table", "x");
		const kp = col.keyPath("length");
		expect(kp.column).toBe(col);
		expect(kp.keyPath).toBe("length");
	});
});
