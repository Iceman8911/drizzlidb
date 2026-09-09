import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { BOOLEAN_COLUMN_CODEC, BooleanColumn, boolean } from "./boolean";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(boolean, () => {
	it("should produce correct bare column surface", () => {
		const col = boolean()["~build"](mockTable, "x");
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

	it("should seed its config enum with the boolean domain {true, false}", () => {
		const { enum: enumDomain } = boolean()["~cfg"];

		expect(enumDomain).toBeInstanceOf(Set);
		expect(enumDomain?.has(true)).toBe(true);
		expect(enumDomain?.has(false)).toBe(true);
		expect(enumDomain?.size).toBe(2);
	});
});

describe("codec", () => {
	const VALUES = [false, true] as const;

	it("should encode booleans to IDB-sortable numbers", () => {
		const { encode } = BOOLEAN_COLUMN_CODEC;

		const falseEncoded = encode(false);
		const trueEncoded = encode(true);

		expect(falseEncoded).toBe(0);
		expect(trueEncoded).toBe(1);
		expect(falseEncoded).toBeLessThan(trueEncoded);
		expect(trueEncoded).toBeGreaterThan(falseEncoded);
	});

	it("should preserve ascending input order in encoded output", () => {
		const { encode } = BOOLEAN_COLUMN_CODEC;

		const encoded = VALUES.map((v) => encode(v));

		expect(encoded[0]).toBeLessThan(encoded[1] as number);
	});

	it("should round-trip every value back to the original boolean", () => {
		for (const value of VALUES) {
			expect(
				BOOLEAN_COLUMN_CODEC.decode(BOOLEAN_COLUMN_CODEC.encode(value)),
			).toBe(value);
		}
	});

	it("is only attached to indexable boolean columns", () => {
		expect(boolean()["~cfg"].codec).toBeUndefined();

		expect(boolean({ indexable: true })["~cfg"].codec).toBe(
			BOOLEAN_COLUMN_CODEC,
		);
	});
});

describe(BooleanColumn.name, () => {
	it("stores raw booleans by default (non-indexable)", () => {
		const col = boolean()["~build"](mockTable, "flag");
		expect(col["~onInsert"](true)).toBe(true);
		expect(col["~onInsert"](false)).toBe(false);
	});

	it("encodes booleans when indexable", () => {
		const col = boolean({ indexable: true })["~build"](mockTable, "flag");
		expect(col["~onInsert"](true)).toBe(1);
		expect(col["~onInsert"](false)).toBe(0);
	});

	it("rejects non-booleans (no 0/1 coercion)", () => {
		expectToThrowDrizzlidbError(
			() => boolean()["~build"](mockTable, "flag")["~onInsert"](1),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should have Boolean discriminant on built column", () => {
		const col = boolean()["~build"](mockTable, "flag");
		expect(col["~type"]).toBe(ColumnTypeEnum.Boolean);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Boolean
		>();
	});
});
