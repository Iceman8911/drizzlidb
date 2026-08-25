import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";

export const createInvalidSchemaError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InvalidSchema, message });
export const createInternalError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InternalError, message });
export const createMigrationError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.MigrationError, message });
export const createValidationError = (message: string, field: string) =>
	new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.ValidationError,
		details: { field },
		message,
	});
export const createInvalidQueryError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.InvalidQuery, message });
export const createAdapterError = (message: string) =>
	new DrizzlidbError({ code: DrizzlidbErrorCodeEnum.AdapterError, message });
