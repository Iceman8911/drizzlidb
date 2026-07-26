import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { BooleanColumn, boolean } from "./boolean";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

describe(boolean, () => {
	it("should produce correct bare column surface", () => {
		const col = boolean()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: boolean;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: boolean;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: boolean;
		}>();
	});
});

describe("codec", () => {
	const VALUES = [false, true] as const;

	it("should encode booleans to IDB-sortable numbers", () => {
		const encoder = boolean()["~cfg"].codec.encode;

		const falseEncoded = encoder(false);
		const trueEncoded = encoder(true);

		expect(falseEncoded).toBe(0);
		expect(trueEncoded).toBe(1);
		expect(falseEncoded).toBeLessThan(trueEncoded);
		expect(trueEncoded).toBeGreaterThan(falseEncoded);
	});

	it("should preserve ascending input order in encoded output", () => {
		const encoder = boolean()["~cfg"].codec.encode;

		const encoded = VALUES.map((v) => encoder(v));

		expect(encoded[0]).toBeLessThan(encoded[1] as number);
	});

	it("should round-trip every value back to the original boolean", () => {
		const codec = boolean()["~cfg"].codec;

		for (const value of VALUES) {
			expect(codec.decode(codec.encode(value))).toBe(value);
		}
	});
});

describe(BooleanColumn.name, () => {
	it("accepts booleans", () => {
		const col = boolean()["~build"]("mock", "flag");
		expect(col["~onInsert"](true)).toBe(true);
		expect(col["~onInsert"](false)).toBe(false);
	});

	it("rejects non-booleans (no 0/1 coercion)", () => {
		expectToThrowDrizzlidbError(
			() => boolean()["~build"]("mock", "flag")["~onInsert"](1),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should have Boolean discriminant on built column", () => {
		const col = boolean()["~build"]("mock", "flag");
		expect(col["~type"]).toBe(ColumnTypeEnum.Boolean);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Boolean
		>();
	});
});
