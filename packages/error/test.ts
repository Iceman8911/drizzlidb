import { expect } from "bun:test";
import { DrizzlidbError, type DrizzlidbErrorCodeEnum } from "./src/error";

/** Used during testing to ensure errors are thrown with the right codes */
export const expectToThrowDrizzlidbError = (
	fn: () => unknown,
	code: DrizzlidbErrorCodeEnum,
): DrizzlidbError => {
	let err: unknown = null;

	try {
		fn();
	} catch (e) {
		err = e;
	}

	expect(err).toBeInstanceOf(DrizzlidbError);
	expect((err as DrizzlidbError).code).toBe(code);

	return err as DrizzlidbError;
};
export const expectToThrowDrizzlidbErrorAsync = async (
	fn: () => Promise<unknown>,
	code: DrizzlidbErrorCodeEnum,
): Promise<DrizzlidbError> => {
	let err: unknown = null;

	try {
		await fn();
	} catch (e) {
		err = e;
	}

	expect(err).toBeInstanceOf(DrizzlidbError);
	expect((err as DrizzlidbError).code).toBe(code);

	return err as DrizzlidbError;
};
