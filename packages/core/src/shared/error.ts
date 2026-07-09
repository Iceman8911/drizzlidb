import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";

export const createInvalidSchemaError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InvalidSchema, message });
export const createInternalError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InternalError, message });
