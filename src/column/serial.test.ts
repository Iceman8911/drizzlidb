import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { serial } from "./serial";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(serial.name, () => {
	it("should produce correct bare column surface", () => {
		const col = serial()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x?: number;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: number;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: number;
		}>();
		expect(col["~cfg"].validators).toHaveLength(1);
	});

	describe("rejection", () => {
		it("should throw when .brand() is called", () => {
			const err = expectToThrowDrizzlidbError(
				//@ts-expect-error Testing that this throws
				() => serial().brand(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expect(err.message).toContain(".brand()");
		});

		it("should throw when .computed() is called", () => {
			const err = expectToThrowDrizzlidbError(
				//@ts-expect-error Testing that this throws
				() => serial().computed(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expect(err.message).toContain(".computed()");
		});

		it("should throw when .default() is called", () => {
			const err = expectToThrowDrizzlidbError(
				//@ts-expect-error Testing that this throws
				() => serial().default(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expect(err.message).toContain(".default()");
		});

		it("should throw when .nullable() is called", () => {
			const err = expectToThrowDrizzlidbError(
				//@ts-expect-error Testing that this throws
				() => serial().nullable(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expect(err.message).toContain(".nullable()");
		});

		it("should throw when .update() is called", () => {
			const err = expectToThrowDrizzlidbError(
				//@ts-expect-error Testing that this throws
				() => serial().update(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expect(err.message).toContain(".update()");
		});
	});

	it("should reject non-integer values via the built-in validator", () => {
		const col = serial()["~build"](mockTable, "x");
		const validate = col["~cfg"].validators?.[0];

		expect(validate).toBeTypeOf("function");
		expect(validate?.(1)).toBe(true);
		expect(validate?.(Number.MAX_SAFE_INTEGER)).toBe(true);
		expect(validate?.(-5)).toBe(true);
		expect(validate?.(1.5)).toBe(false);
		expect(validate?.(NaN)).toBe(false);
		expect(validate?.(Infinity)).toBe(false);
	});

	it("should have Serial discriminant on built column", () => {
		const col = serial()["~build"](mockTable, "x");
		expect(col["~type"]).toBe(ColumnTypeEnum.Serial);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Serial
		>();
	});
});
