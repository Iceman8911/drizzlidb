import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { StorageKeyRange, StorageTransactionMode } from "../adapter/base";
import type { IdbTypeDirectlyIndexable } from "./types/idb";
import type { GenericObject, Satisfies } from "./types/util";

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
	.$("TransactionError")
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
	.$("SecurityError")
	.$("DatabaseVersionInvalid")
	.$("UpgradeError")
	.$("DatabaseDeletionFailed")
	.$("DatabaseOpenConflict")
	.$("ReadOnlyError")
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
			/** Database name */
			db: string;

			version: {
				old: number;
				new?: number | null;
			};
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
		[DrizzlidbErrorCodeEnum.TransactionError]: {
			reason: "db-closed" | "missing-table-or-index" | "committed";
			tables: ReadonlyArray<string>;
			mode: StorageTransactionMode;
			/** Db Name */
			name: string;
		};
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

		/** Storage is inaccesible or the request originated from an opaque origin. */
		[DrizzlidbErrorCodeEnum.SecurityError]: never;

		[DrizzlidbErrorCodeEnum.DatabaseVersionInvalid]: {
			/** The version number used that caused this error */
			used: number;

			/** The minimum version number required to succeed */
			minExpected: number;
		};

		[DrizzlidbErrorCodeEnum.UpgradeError]: {
			/** Database name */
			db: string;

			version: {
				old: number;
				new?: number | null;
			};
		};

		[DrizzlidbErrorCodeEnum.DatabaseDeletionFailed]: {
			db: string;
			reason: "blocked" | "unknown";
		};

		[DrizzlidbErrorCodeEnum.DatabaseOpenConflict]: {
			/** Name of the database that has the conflict */
			db: string;

			/** State of the previously existing db */
			state: "pending" | "opened";
		};

		[DrizzlidbErrorCodeEnum.ReadOnlyError]: {
			/** The table on which the error occured */
			table: string;
		} & (
			| {
					/** The key (if any) used to attempt insertion of the value */
					key?: IdbTypeDirectlyIndexable | StorageKeyRange;
					operation: "add" | "put";

					/**
					 * NOTE: Don't mutate this
					 */
					value: GenericObject;
			  }
			| {
					/** The key used to attempt deletion */
					key: IdbTypeDirectlyIndexable | StorageKeyRange;
					operation: "delete";
			  }
			| { operation: "clear" }
		);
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

	/** Synthesizes an error message from an unknown parameter */
	static toStr(e: unknown): string {
		return e instanceof Error ? e.message : String(e);
	}

	/** Synthesizes an internal error from an unknown parameter */
	static toErr(
		e: unknown,
	): DrizzlidbError<typeof DrizzlidbErrorCodeEnum.InternalError> {
		return e instanceof DrizzlidbError
			? e
			: new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InternalError,
					message: DrizzlidbError.toStr(e),
					options: { cause: e },
				});
	}
}
