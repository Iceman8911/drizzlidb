import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";

export const createReservedIdentifierError = (identifier: string) =>
	new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InvalidSchema,
		message: `"${identifier}" is reserved and cannot be used`,
	});
export const createInvalidSchemaError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InvalidSchema, message });
