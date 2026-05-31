import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";

export const catchAndRethrowSynchronousErrors = async <T>(
	cb: () => T | Promise<T>,
	errCb?: (e: unknown) => DrizzlidbError | undefined,
) => {
	try {
		return await cb();
	} catch (e) {
		throw (
			errCb?.(e) ??
			DrizzlidbError.toInternalErr(e, DrizzlidbErrorCodeEnum.AdapterError)
		);
	}
};
