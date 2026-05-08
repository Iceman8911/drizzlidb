import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { Satisfies } from "./types";

/**
 * Discriminated error codes for Drizzlidb.
 */
export const DrizzlidbErrorCodeEnum = MinimalEnumBuilder.new({
	valueType: "key",
})
	.$("SchemaInvalid")
	.$("QueryInvalid")
	.$("ValidationFailed")
	.$("ConstraintValidation")
	.$("RecordNotFound")
	.$("TransactionAborted")
	.$("DatabaseBlocked")
	.$("QuotaExceeded")
	.$("SerializationFailed")
	.$("AdapterError")
	.$("InternalError")
	.$("ColumnInvalid")
	.build();
export type DrizzlidbErrorCodeEnum =
	typeof DrizzlidbErrorCodeEnum.$.infer.values;

/**
 * Details map for each discriminated code.
 */
export type DrizzlidbErrorDetailsMap = Satisfies<
	{
		[DrizzlidbErrorCodeEnum.AdapterError]: {
			/** Adapter name */
			name: string;
		};
		[DrizzlidbErrorCodeEnum.ColumnInvalid]: {
			/** Column name */
			name?: string;
			/** The column type */
			type: string;
		};
		[DrizzlidbErrorCodeEnum.ConstraintValidation]: {
			constraint?: string;
			key?: IDBValidKey;
			fields?: string[];
		};
		[DrizzlidbErrorCodeEnum.DatabaseBlocked]: {
			oldVersion?: number;
			newVersion?: number;
		};
		[DrizzlidbErrorCodeEnum.InternalError]: Record<string, never>;
		[DrizzlidbErrorCodeEnum.QueryInvalid]: { operation?: string };
		[DrizzlidbErrorCodeEnum.QuotaExceeded]: Record<string, never>;
		[DrizzlidbErrorCodeEnum.RecordNotFound]: { key?: IDBValidKey };
		[DrizzlidbErrorCodeEnum.SchemaInvalid]: { path?: string; reason?: string };
		[DrizzlidbErrorCodeEnum.SerializationFailed]: {
			column?: string;
			value?: unknown;
		};
		[DrizzlidbErrorCodeEnum.TransactionAborted]: { transactionId?: string };
		[DrizzlidbErrorCodeEnum.ValidationFailed]: {
			field?: string;
			value?: unknown;
		};
	},
	Record<DrizzlidbErrorCodeEnum, unknown>
>;

/**
 * Shared metadata for constructing errors.
 */
export type DrizzlidbErrorOptions = {
	cause?: unknown;
	operation?: string;
	table?: string;
	transactionId?: string;
	retryable?: boolean;
};

/**
 * Single discriminated error class for Drizzlidb.
 */
export class DrizzlidbError<
	C extends DrizzlidbErrorCodeEnum = DrizzlidbErrorCodeEnum,
> extends Error {
	readonly code: C;
	readonly details: DrizzlidbErrorDetailsMap[C];

	readonly operation?: string;
	readonly table?: string;
	readonly transactionId?: string;
	readonly retryable?: boolean;

	constructor({
		code,
		details,
		message,
		options,
	}: {
		code: C;
		message: string;
		details: DrizzlidbErrorDetailsMap[C];
		options?: DrizzlidbErrorOptions;
	}) {
		super(message, options);
		this.name = "DrizzlidbError";
		this.code = code;
		this.details = details;

		this.operation = options?.operation;
		this.table = options?.table;
		this.transactionId = options?.transactionId;
		this.retryable = options?.retryable;
	}
}
