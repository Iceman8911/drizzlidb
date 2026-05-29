import { describe, expect, it } from "bun:test";

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "./index";

describe("DrizzlidbError basics", () => {
	it("toStr converts Error and non-Error values to strings", () => {
		expect(DrizzlidbError.toStr("plain")).toBe("plain");
		expect(DrizzlidbError.toStr(new Error("boom"))).toBe("boom");
	});

	it("toErr returns an InternalError for non-DrizzlidbError inputs", () => {
		const e = new TypeError("oops");
		const converted = DrizzlidbError.toErr(e);

		expect(converted).toBeInstanceOf(DrizzlidbError);
		expect(converted.name).toBe(DrizzlidbErrorCodeEnum.InternalError);
		expect(converted.options?.cause).toBe(e);
	});

	it("toErr returns the same instance when passed a DrizzlidbError", () => {
		const d = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.SchemaInvalid,
			message: "bad schema",
		});

		expect(DrizzlidbError.toErr(d)).toBe(d);
	});

	it("constructs with and without details correctly", () => {
		const noDetails = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.SchemaInvalid,
			message: "no details",
		});

		expect(noDetails.name).toBe(DrizzlidbErrorCodeEnum.SchemaInvalid);

		const withDetails = new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.AdapterError,
			details: { name: "idb" },
			message: "adapter failure",
		});

		expect(withDetails.name).toBe(DrizzlidbErrorCodeEnum.AdapterError);
		expect(withDetails.details).toMatchObject({ name: "idb" });
	});
});
