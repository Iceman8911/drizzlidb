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
	.$("SecurityError")
	.build();
export type DrizzlidbErrorCodeEnum =
	typeof DrizzlidbErrorCodeEnum.$.infer.values;

const {
	AdapterError,
	CodecError,
	ConstraintNullabilityViolation,
	ConstraintViolation,
	DatabaseBlocked,
	DuplicatePrimaryKey,
	InitializationFailed,
	InternalError,
	MigrationError,
	PrimaryKeyConflict,
	QueryInvalid,
	QuotaExceeded,
	SchemaInvalid,
	SecurityError,
	SerializationFailed,
	TransactionAborted,
	ValidationError,
} = DrizzlidbErrorCodeEnum;

/**
 * Details map for each discriminated code.
 */
export type DrizzlidbErrorDetailsMap = Satisfies<
	{
		[AdapterError]: {
			/** Adapter name */
			name: string;
		};
		[SchemaInvalid]: never;
		[ConstraintViolation]: {
			constraint?: string;
			key?: IDBValidKey;
			fields?: string[];
		};
		[DatabaseBlocked]: {
			/** Database name */
			database: string;

			version?: {
				old?: number;
				new?: number;
			};
		};
		[InternalError]: never;
		[MigrationError]: {
			/** Table Name */
			name: string;
		};
		[QueryInvalid]: { operation?: string };
		[QuotaExceeded]: never;
		[SerializationFailed]: {
			column?: string;
			value?: unknown;
		};
		[TransactionAborted]: { transactionId?: string };
		[ValidationError]: {
			field?: string;
			value?: unknown;
		};
		/** Multiple primary key constraints on single table */
		[DuplicatePrimaryKey]: {
			column: string;
			existingColumn: string;
			table: string;
		};
		/** Composite primary key conflicts with existing single primary key */
		[PrimaryKeyConflict]: {
			conflictingColumns: string[];
			existingColumn: string;
			table: string;
		};
		/** Nullable columns used in unique or primary key constraints */
		[ConstraintNullabilityViolation]: {
			constraintType: "primary" | "unique";
			columns: string[];
			nullableColumn: string;
			table: string;
		};
		/** Bigint/binary encoding or decoding fails during serialization */
		[CodecError]: {
			operation: "encode" | "decode";
		};

		/** The database could not be initialized properly */
		[InitializationFailed]: {
			/** Database name */
			database: string;
		};

		/** Storage is inaccesible or the request originated from an opaque origin. */
		[SecurityError]: never;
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

	/** Synthesizes an internal error from an unknown parameter */
	static from(e: unknown): DrizzlidbError<typeof InternalError> {
		return e instanceof Error
			? new DrizzlidbError({
					code: InternalError,
					message: e.message,
					options: { cause: e.cause },
				})
			: new DrizzlidbError({ code: InternalError, message: `${e}` });
	}
}
