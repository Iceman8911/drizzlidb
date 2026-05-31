import { describe, expect, it } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "./index";

describe(DrizzlidbError.name, () => {
	it("sets code", () => {
		const err = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidQuery,
			message: "bad query",
		});

		expect(err.code).toBe(DrizzlidbErrorCodeEnum.InvalidQuery);
	});

	it("sets details", () => {
		const err = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.ValidationError,
			details: {
				field: "name",
			},
			message: "bad value",
		});

		expect(err.details).toEqual({
			field: "name",
		});
	});

	it("sets cause", () => {
		const cause = new Error("oops");

		const err = new DrizzlidbError({
			cause,
			code: DrizzlidbErrorCodeEnum.AdapterError,
			message: "adapter failed",
		});

		expect(err.cause).toBe(cause);
	});

	it("extends Error", () => {
		const err = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InternalError,
			message: "boom",
		});

		expect(err).toBeInstanceOf(Error);
		expect(err).toBeInstanceOf(DrizzlidbError);
	});

	it("narrows constraint violation details", () => {
		const err = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.ConstraintViolation,
			details: {
				kind: "unique",
			},
			message: "duplicate",
		});

		if (err.code === DrizzlidbErrorCodeEnum.ConstraintViolation) {
			expect(err.details?.kind).toBe("unique");
		}
	});

	describe(DrizzlidbError.toErr.name, () => {
		it("returns same DrizzlidbError instance", () => {
			const err = new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InternalError,
				message: "oops",
			});

			expect(DrizzlidbError.toErr(err)).toBe(err);
		});

		it("wraps Error instances", () => {
			const cause = new TypeError("bad");

			const err = DrizzlidbError.toErr(
				cause,
				DrizzlidbErrorCodeEnum.AdapterError,
			);

			expect(err.code).toBe(DrizzlidbErrorCodeEnum.AdapterError);

			expect(err.cause).toBe(cause);
		});

		it("wraps non-error values", () => {
			const err = DrizzlidbError.toErr(
				123,
				DrizzlidbErrorCodeEnum.InternalError,
			);

			expect(err.code).toBe(DrizzlidbErrorCodeEnum.InternalError);

			expect(err.message).toBe("123");
		});
	});
});
