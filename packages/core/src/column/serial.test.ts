// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { type DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { SerialColumnBuilder, serial } from "./serial";
import { createTableMock } from "./shared/test";

describe(serial.name, () => {
	it("should produce correct bare column surface", () => {
		const col = serial()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: number }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Serial);
		expect(col["~cfg"].validators).toHaveLength(1);
	});

	describe("rejection: unsupported builder methods", () => {
		it("should throw when .brand() is called", () => {
			const err = expectToThrowDrizzlidbError(
				() => serial().brand(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			) as DrizzlidbError;
			expect(err.message).toContain(".brand()");
		});

		it("should throw when .computed() is called", () => {
			const err = expectToThrowDrizzlidbError(
				() => serial().computed(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			) as DrizzlidbError;
			expect(err.message).toContain(".computed()");
		});

		it("should throw when .default() is called", () => {
			const err = expectToThrowDrizzlidbError(
				() => serial().default(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			) as DrizzlidbError;
			expect(err.message).toContain(".default()");
		});

		it("should throw when .nullable() is called", () => {
			const err = expectToThrowDrizzlidbError(
				() => serial().nullable(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			) as DrizzlidbError;
			expect(err.message).toContain(".nullable()");
		});

		it("should throw when .update() is called", () => {
			const err = expectToThrowDrizzlidbError(
				() => serial().update(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			) as DrizzlidbError;
			expect(err.message).toContain(".update()");
		});
	});

	describe(SerialColumnBuilder.prototype.validate.name, () => {
		it("should reject non-integer values via the built-in validator", () => {
			const col = serial()["~build"](createTableMock(), "x");
			const validate = col["~cfg"].validators?.[0];

			expect(validate).toBeTypeOf("function");
			expect(validate?.(1)).toBe(true);
			expect(validate?.(Number.MAX_SAFE_INTEGER)).toBe(true);
			expect(validate?.(-5)).toBe(true);
			expect(validate?.(1.5)).toBe(false);
			expect(validate?.(NaN)).toBe(false);
			expect(validate?.(Infinity)).toBe(false);
		});
	});
});
