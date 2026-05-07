/**
 * Discriminated error codes for Drizzlidb.
 */
export type DrizzlidbErrorCode =
	| "schema_invalid"
	| "query_invalid"
	| "validation_failed"
	| "constraint_violation"
	| "record_not_found"
	| "transaction_aborted"
	| "database_blocked"
	| "quota_exceeded"
	| "serialization_failed"
	| "adapter_error"
	| "internal_error";

/**
 * Details map for each discriminated code.
 */
export type DrizzlidbErrorDetailsMap = {
	schema_invalid: { path?: string; reason?: string };
	query_invalid: { operation?: string };
	validation_failed: { field?: string; value?: unknown };
	constraint_violation: {
		constraint?: string;
		key?: IDBValidKey;
		fields?: string[];
	};
	record_not_found: { key?: IDBValidKey };
	transaction_aborted: { transactionId?: string };
	database_blocked: { oldVersion?: number; newVersion?: number };
	quota_exceeded: Record<string, never>;
	serialization_failed: { column?: string; value?: unknown };
	adapter_error: { adapterName?: string };
	internal_error: Record<string, never>;
};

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
	C extends DrizzlidbErrorCode = DrizzlidbErrorCode,
> extends Error {
	readonly code: C;
	readonly details: DrizzlidbErrorDetailsMap[C];

	readonly operation?: string;
	readonly table?: string;
	readonly transactionId?: string;
	readonly retryable?: boolean;

	constructor(
		code: C,
		message: string,
		details: DrizzlidbErrorDetailsMap[C],
		options?: DrizzlidbErrorOptions,
	) {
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
