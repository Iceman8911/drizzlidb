import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { ColumnTypeEnum } from "./column";
import type { IdbType } from "./types/idb";
import type { Satisfies } from "./types/util";

type IDBValidKey =
	| IdbType.DirectlyIndexable
	| readonly IdbType.DirectlyIndexable[];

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
	.$("MigrationError")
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
		[DrizzlidbErrorCodeEnum.SchemaInvalid]: {
			/** Column name */
			name?: string;
			/** The column type */
			type: ColumnTypeEnum;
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
		[DrizzlidbErrorCodeEnum.InternalError]: never;
		[DrizzlidbErrorCodeEnum.MigrationError]: { name?: string };
		[DrizzlidbErrorCodeEnum.QueryInvalid]: { operation?: string };
		[DrizzlidbErrorCodeEnum.QuotaExceeded]: never;
		[DrizzlidbErrorCodeEnum.RecordNotFound]: { key?: IDBValidKey };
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
	readonly details: DrizzlidbErrorDetailsMap[C];
	override readonly name: C;

	readonly options?: DrizzlidbErrorOptions;

	constructor({
		code,
		details,
		message,
		options,
	}: {
		code: C;
		message: string;
		options?: DrizzlidbErrorOptions;
	} & (DrizzlidbErrorDetailsMap[C] extends never
		? {
				details?: DrizzlidbErrorDetailsMap[C];
			}
		: {
				details: DrizzlidbErrorDetailsMap[C];
			})) {
		super(message, options);
		this.name = code;
		this.details = details ?? ("" as never);
		this.options = options;
	}
}
