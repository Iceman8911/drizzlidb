import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";

export const createInvalidSchemaError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InvalidSchema, message });
export const createInternalError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InternalError, message });
export const createMigrationError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.MigrationError, message });
