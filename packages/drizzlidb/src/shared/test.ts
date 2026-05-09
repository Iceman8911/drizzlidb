import { expect } from "bun:test";
import { DrizzlidbError, type DrizzlidbErrorCodeEnum } from "./error";

/** Used during testing to ensure errors are thrown with the right codes */
export const expectToThrowDrizzlidbError = (
	fn: () => unknown,
	code: DrizzlidbErrorCodeEnum,
) => {
	let err: unknown = null;

	try {
		fn();
	} catch (e) {
		err = e;
	}

	expect(err).toBeInstanceOf(DrizzlidbError);
	expect((err as DrizzlidbError).name).toBe(code);
};
