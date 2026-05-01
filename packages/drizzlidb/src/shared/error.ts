/**
 * Shared metadata accepted by all DrizzliDB errors.
 */
export type DrizzlidbErrorOptions = {
	cause?: unknown;
	operation?: string;
	table?: string;
	transactionId?: string;
	retryable?: boolean;
};

/**
 * Base class for all DrizzliDB errors.
 */
export abstract class DrizzlidbError
	extends Error
	implements DrizzlidbErrorOptions
{
	abstract readonly code: string;

	override cause?: unknown;

	readonly operation?: string;
	readonly table?: string;
	readonly transactionId?: string;
	readonly retryable?: boolean;

	constructor(message: string, options?: DrizzlidbErrorOptions) {
		super(message);

		this.cause = options?.cause;
		this.operation = options?.operation;
		this.table = options?.table;
		this.transactionId = options?.transactionId;
		this.retryable = options?.retryable;
	}
}

/**
 * Options for schema-related errors.
 */
export type SchemaErrorOptions = DrizzlidbErrorOptions & {
	schemaPath?: string;
};

/**
 * Thrown when a schema definition is invalid.
 */
export class SchemaError extends DrizzlidbError {
	readonly code = "schema_error";
	readonly schemaPath?: string;

	constructor(message: string, options?: SchemaErrorOptions) {
		super(message, options);
		this.schemaPath = options?.schemaPath;
	}
}

/**
 * Thrown when a query is invalid or cannot be constructed.
 */
export class QueryError extends DrizzlidbError {
	readonly code = "query_error";
}

/**
 * Options for validation failures.
 */
export type ValidationErrorOptions = DrizzlidbErrorOptions & {
	field?: string;
	value?: unknown;
};

/**
 * Thrown when incoming data fails validation.
 */
export class ValidationError extends DrizzlidbError {
	readonly code = "validation_error";
	readonly field?: string;
	readonly value?: unknown;

	constructor(message: string, options?: ValidationErrorOptions) {
		super(message, options);
		this.field = options?.field;
		this.value = options?.value;
	}
}

/**
 * Thrown when a transaction is aborted and can usually be retried.
 */
export class TransactionAbortedError extends DrizzlidbError {
	readonly code = "transaction_aborted";

	constructor(message: string, options?: DrizzlidbErrorOptions) {
		super(message, { ...options, retryable: true });
	}
}

/**
 * Options for constraint violations.
 */
export type ConstraintViolationErrorOptions = DrizzlidbErrorOptions & {
	constraint?: string;
	key?: IDBValidKey;
};

/**
 * Thrown when a uniqueness or primary-key constraint is violated.
 */
export class ConstraintViolationError extends DrizzlidbError {
	readonly code = "constraint_violation";
	readonly constraint?: string;
	readonly key?: IDBValidKey;

	constructor(message: string, options?: ConstraintViolationErrorOptions) {
		super(message, options);
		this.constraint = options?.constraint;
		this.key = options?.key;
	}
}

/**
 * Options for missing record errors.
 */
export type RecordNotFoundErrorOptions = DrizzlidbErrorOptions & {
	key?: IDBValidKey;
};

/**
 * Thrown when an operation expects a record that does not exist.
 */
export class RecordNotFoundError extends DrizzlidbError {
	readonly code = "record_not_found";
	readonly key?: IDBValidKey;

	constructor(message: string, options?: RecordNotFoundErrorOptions) {
		super(message, options);
		this.key = options?.key;
	}
}

/**
 * Thrown when the database is no longer open.
 */
export class DatabaseClosedError extends DrizzlidbError {
	readonly code = "database_closed";

	constructor(message: string, options?: DrizzlidbErrorOptions) {
		super(message, { ...options, retryable: true });
	}
}

/**
 * Options for blocked database upgrade errors.
 */
export type DatabaseBlockedErrorOptions = DrizzlidbErrorOptions & {
	oldVersion?: number;
	newVersion?: number;
};

/**
 * Thrown when a database upgrade is blocked by another connection.
 */
export class DatabaseBlockedError extends DrizzlidbError {
	readonly code = "database_blocked";
	readonly oldVersion?: number;
	readonly newVersion?: number;

	constructor(message: string, options?: DatabaseBlockedErrorOptions) {
		super(message, options);
		this.oldVersion = options?.oldVersion;
		this.newVersion = options?.newVersion;
	}
}

/**
 * Options for version mismatch errors.
 */
export type VersionMismatchErrorOptions = DrizzlidbErrorOptions & {
	expectedVersion?: number;
	actualVersion?: number;
};

/**
 * Thrown when the requested database version does not match the current version.
 */
export class VersionMismatchError extends DrizzlidbError {
	readonly code = "version_mismatch";
	readonly expectedVersion?: number;
	readonly actualVersion?: number;

	constructor(message: string, options?: VersionMismatchErrorOptions) {
		super(message, options);
		this.expectedVersion = options?.expectedVersion;
		this.actualVersion = options?.actualVersion;
	}
}

/**
 * Thrown when the storage quota has been exceeded.
 */
export class QuotaExceededError extends DrizzlidbError {
	readonly code = "quota_exceeded";

	constructor(message: string, options?: DrizzlidbErrorOptions) {
		super(message, { ...options, retryable: false });
	}
}

/**
 * Options for serialization failures.
 */
export type SerializationErrorOptions = DrizzlidbErrorOptions & {
	column?: string;
	value?: unknown;
};

/**
 * Thrown when a value cannot be serialized or deserialized.
 */
export class SerializationError extends DrizzlidbError {
	readonly code = "serialization_error";
	readonly column?: string;
	readonly value?: unknown;

	constructor(message: string, options?: SerializationErrorOptions) {
		super(message, options);
		this.column = options?.column;
		this.value = options?.value;
	}
}

/**
 * Options for adapter-level failures.
 */
export type AdapterErrorOptions = DrizzlidbErrorOptions & {
	adapterName?: string;
};

/**
 * Thrown when a storage adapter fails.
 */
export class AdapterError extends DrizzlidbError {
	readonly code = "adapter_error";
	readonly adapterName?: string;

	constructor(message: string, options?: AdapterErrorOptions) {
		super(message, options);
		this.adapterName = options?.adapterName;
	}
}

/**
 * Thrown when DrizzliDB reaches an impossible internal state.
 */
export class InternalError extends DrizzlidbError {
	readonly code = "internal_error";
}
