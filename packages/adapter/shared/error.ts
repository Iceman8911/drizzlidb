import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";

export type ValidAdapterErrorEnum =
	| typeof DrizzlidbErrorCodeEnum.AdapterError
	| typeof DrizzlidbErrorCodeEnum.ConstraintViolation
	| typeof DrizzlidbErrorCodeEnum.TransactionError;

export const catchAndRethrowSynchronousErrors = async <TReturnVal>(
	cb: () => TReturnVal | Promise<TReturnVal>,
	errCb?: (e: unknown) => DrizzlidbError<ValidAdapterErrorEnum> | undefined,
): Promise<TReturnVal> => {
	try {
		return await cb();
	} catch (e) {
		throw errCb?.(e) ?? toAdapterError(e);
	}
};

export const toAdapterError = (e: unknown) =>
	DrizzlidbError.toErr(e, DrizzlidbErrorCodeEnum.AdapterError);
