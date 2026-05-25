import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { IdbTypeDirectlyIndexable } from "./types/idb";
import type { Satisfies } from "./types/util";

type IDBValidKey = IdbTypeDirectlyIndexable;

/**
 * Discriminated error codes for Drizzlidb.
 */
export const DrizzlidbErrorCodeEnum = MinimalEnumBuilder.new({
	valueType: "key",
})
	.$("SchemaInvalid")
	.$("QueryInvalid")
	.$("ValidationError")
	.$("ConstraintViolation")
	.$("TransactionAborted")
	.$("DatabaseBlocked")
	.$("QuotaExceeded")
	.$("SerializationFailed")
	.$("AdapterError")
	.$("InternalError")
	.$("MigrationError")
	.$("DuplicatePrimaryKey")
	.$("PrimaryKeyConflict")
	.$("ConstraintNullabilityViolation")
	.$("CodecError")
	.$("InitializationFailed")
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
		[DrizzlidbErrorCodeEnum.SchemaInvalid]: never;
		[DrizzlidbErrorCodeEnum.ConstraintViolation]: {
			constraint?: string;
			key?: IDBValidKey;
			fields?: string[];
		};
		[DrizzlidbErrorCodeEnum.DatabaseBlocked]: {
			oldVersion?: number;
			newVersion?: number;
		};
		[DrizzlidbErrorCodeEnum.InternalError]: never;
		[DrizzlidbErrorCodeEnum.MigrationError]: {
			/** Table Name */
			name: string;
		};
		[DrizzlidbErrorCodeEnum.QueryInvalid]: { operation?: string };
		[DrizzlidbErrorCodeEnum.QuotaExceeded]: never;
		[DrizzlidbErrorCodeEnum.SerializationFailed]: {
			column?: string;
			value?: unknown;
		};
		[DrizzlidbErrorCodeEnum.TransactionAborted]: { transactionId?: string };
		[DrizzlidbErrorCodeEnum.ValidationError]: {
			field?: string;
			value?: unknown;
		};
		/** Multiple primary key constraints on single table */
		[DrizzlidbErrorCodeEnum.DuplicatePrimaryKey]: {
			column: string;
			existingColumn: string;
			table: string;
		};
		/** Composite primary key conflicts with existing single primary key */
		[DrizzlidbErrorCodeEnum.PrimaryKeyConflict]: {
			conflictingColumns: string[];
			existingColumn: string;
			table: string;
		};
		/** Nullable columns used in unique or primary key constraints */
		[DrizzlidbErrorCodeEnum.ConstraintNullabilityViolation]: {
			constraintType: "primary" | "unique";
			columns: string[];
			nullableColumn: string;
			table: string;
		};
		/** Bigint/binary encoding or decoding fails during serialization */
		[DrizzlidbErrorCodeEnum.CodecError]: {
			operation: "encode" | "decode";
		};

		/** The database could not be initialized properly */
		[DrizzlidbErrorCodeEnum.InitializationFailed]: {
			/** Database name */
			database: string;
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
