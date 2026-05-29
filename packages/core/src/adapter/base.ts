/* eslint-disable @typescript-eslint/no-explicit-any */

import type { Promisable } from "type-fest";
import type { IdbTypeDirectlyIndexable } from "../shared/types/idb";
import type { GenericObject } from "../shared/types/util";

/**
 * Key type compatible with IndexedDB structured clone keys.
 *
 * This is the primary key domain used by the abstraction layer.
 */
type StorageKey = IdbTypeDirectlyIndexable;

/**
 * Transaction mode supported by the storage layer.
 *
 * `readonly` is for pure reads.
 * `readwrite` is for mutations.
 */
export type StorageTransactionMode = "readonly" | "readwrite";

/**
 * Scan direction for ordered iteration.
 *
 * `next` iterates from low to high.
 * `prev` iterates from high to low.
 */
export type StorageScanDirection = "next" | "prev";

interface StorageKeyRangeVal {
	key: StorageKey;

	/** If `true`, excludes the bound (e.g gt vs gte, lt vs lte) */
	open: boolean;
}

/**
 * Range filter used for index and table scans.
 *
 * Implementations may translate this into native range objects or apply it
 * manually when the backend cannot express the range natively.
 */
export type StorageKeyRange = {
	/** Lower bound. */
	gt?: StorageKeyRangeVal;

	/** Upper bound. */
	lt?: StorageKeyRangeVal;

	/** Overrides `gt` and `lt` */
	only?: StorageKey;
};

/**
 * Scan configuration for streaming queries.
 *
 */
export interface StorageScanOptions {
	/**
	 * Scan direction.
	 *
	 * Defaults to forward traversal.
	 */
	readonly direction?: StorageScanDirection;

	// /**
	//  * When true, the implementation may omit values from emitted records.
	//  *
	//  * NOTE: Only useful in `.scan()`
	//  */
	// readonly keysOnly?: boolean;

	/**
	 * Maximum number of matching records to emit.
	 */
	readonly limit?: number;

	/**
	 * Number of matching records to skip before emitting results.
	 */
	readonly offset?: number;

	/**
	 * Optional key range constraint.
	 */
	readonly range?: StorageKeyRange;

	/**
	 * Whether the index enforces unique keys.
	 */
	readonly unique?: boolean;

	// /**
	//  * When true, the implementation may omit keys from emitted records.
	//  *
	//  * NOTE: Only useful in `.scan()`
	//  */
	// readonly valuesOnly?: boolean;
}

/**
 * Record emitted during scans.
 *
 * The `key` field is always present. `primaryKey` is useful for index scans.
 * `value` may be omitted for key-only scans.
 */
export interface StorageRecord<T extends GenericObject = GenericObject> {
	/** The scanned key, or the index key when iterating an index. */
	readonly key: StorageKey;

	/** The primary key for the underlying record, when applicable. */
	readonly primaryKey: StorageKey;

	/** The stored value, when values are included in the scan. */
	readonly value: T;
}

/** For the `...many` variant args  */
export type StorageKeyIterableOrRange = Iterable<StorageKey> | StorageKeyRange;

/**
 * Table abstraction (primary storage unit).
 *
 * This is the main read/write access point for a logical collection.
 */
export interface StorageTable<T extends GenericObject = GenericObject> {
	/**
	 * Inserts a record if the key does not already exist.
	 *
	 * Returns the resulting primary key.
	 */
	add(value: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Removes every record from the table.
	 */
	clear(): Promise<void>;

	/**
	 * Counts records that match the provided range.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Deletes a record by primary key.
	 */
	delete(key: StorageKey): Promise<void>;

	/**
	 * Deletes many records efficiently.
	 *
	 * Backends may batch this natively or emulate it.
	 */
	deleteMany(keys: StorageKeyIterableOrRange): Promise<void>;

	/**
	 * Retrieves a record by primary key.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves many records.
	 *
	 * Prefer this when the backend can batch lookups efficiently.
	 */
	getAll(options?: StorageScanOptions): Promise<ReadonlyArray<T>>;

	/**
	 * Retrieves all matching keys eagerly.
	 *
	 * Prefer `scan()` for large result sets when streaming is available.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Retrieves many records by primary keys in request order.
	 */
	getMany(keys: Iterable<StorageKey>): Promise<ReadonlyArray<T | undefined>>;

	/**
	 * Checks whether a key exists.
	 */
	has(key: StorageKey): Promise<boolean>;

	/**
	 * Retrieves a secondary index handle.
	 *
	 * Implementations should reject if the index does not exist.
	 */
	index<TIndex extends GenericObject = T>(name: string): StorageIndex<TIndex>;

	/**
	 * Table name.
	 */
	readonly name: string;

	/**
	 * Stores or replaces a record.
	 *
	 * Returns the resulting primary key.
	 */
	put(value: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Stores or replaces many records efficiently.
	 */
	putMany(entries: Iterable<{ key?: StorageKey; value: T }>): Promise<void>;

	/**
	 * Streams matching records.
	 *
	 * Implementations should avoid materializing the full result set when
	 * the backend can iterate natively.
	 */
	scan(options?: StorageScanOptions): AsyncIterable<StorageRecord<T>>;
}

/**
 * Secondary index abstraction.
 *
 * This exposes the same query shape as tables, but keyed by the index key.
 */
export interface StorageIndex<T extends GenericObject = GenericObject> {
	/**
	 * Counts records that match the provided range.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Retrieves the first matching record by index key.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves all matching records eagerly.
	 */
	getAll(options?: StorageScanOptions): Promise<T[]>;

	/**
	 * Retrieves all matching keys eagerly.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<StorageKey[]>;

	/** The key path of the index */
	keyPath: string | ReadonlyArray<string> | null;

	/**
	 * Index name.
	 */
	readonly name: string;

	/**
	 * Streams matching records from the index.
	 *
	 * Each emitted record may include the primary key alongside the index key.
	 */
	scan(options?: StorageScanOptions): AsyncIterable<StorageRecord<T>>;
}

/**
 * Transaction context.
 *
 * All table access inside the callback should be bound to this transaction.
 */
export interface StorageTransaction {
	/**
	 * Aborts the transaction and reverts changes.
	 *
	 * Implementations should reject further use of the transaction after this
	 * is called.
	 */
	abort(reason?: unknown): Promise<void>;

	/** Saves all changes in the transaction and ends it. */
	commit(): Promise<void>;

	/**
	 * Transaction mode.
	 */
	readonly mode: StorageTransactionMode;

	/**
	 * Retrieves a table handle within the active transaction.
	 */
	table<T extends GenericObject = GenericObject>(name: string): StorageTable<T>;

	/** For implementations that have uncontrollable auto-commiting transactions like indexedDB. Otherwise, the promise should be returned as-is.
	 *
	 * NOTE: Only use this when necessary since implementations will likely be expensive in order to stave off auto-committing.
	 */
	waitFor<TReturnVal>(promise: Promise<TReturnVal>): Promise<TReturnVal>;
}

export interface StorageSchemaIndexOptions {
	/**
	 * Whether array values should expand into multiple index entries.
	 *
	 * This mirrors IndexedDB multiEntry behavior.
	 */
	multiEntry?: boolean;

	/** Whether duplicate index keys are forbidden. */
	unique?: boolean;
}

export interface StorageSchemaPrimaryKeyOptions {
	/** Whether keys should auto-increment. */
	autoIncrement?: boolean;

	/** Primary key path.
	 *
	 * Can either be an idb-compliant keypath for a single primary index, or an array of idb-compliant keypaths for a composite primary index.
	 */
	keyPath?: string | ReadonlyArray<string>;
}

/**
 * Schema management layer.
 *
 * This is the place for table and index creation/deletion during upgrades.
 *
 * Every method takes in an optional transaction argument if you wish to avoid creating transactions and wasting em
 */
export interface StorageSchemaCreateIndexArg<
	T extends StorageTransaction = StorageTransaction,
> {
	keyPath: string | ReadonlyArray<string>;
	name: string;
	options?: StorageSchemaIndexOptions;
	table: string;
	trx?: T;
}

export interface StorageSchemaCreateTableArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	options?: StorageSchemaPrimaryKeyOptions;
	trx?: T;
}

export interface StorageSchemaDeleteIndexArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	table: string;
	trx?: T;
}

export interface StorageSchemaDeleteTableArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	trx?: T;
}

export interface StorageSchemaGetTableArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	trx?: T;
}

export interface StorageSchemaHasIndexArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	table: string;
	trx?: T;
}

export interface StorageSchemaListIndexesArg<
	T extends StorageTransaction = StorageTransaction,
> {
	table: string;
	trx?: T;
}

export interface StorageSchemaListTablesArg<
	T extends StorageTransaction = StorageTransaction,
> {
	trx?: T;
}

export interface StorageSchema {
	/**
	 * Creates a secondary index on an existing table.
	 */
	createIndex(arg: StorageSchemaCreateIndexArg): Promise<void>;

	/**
	 * Creates a new table.
	 *
	 * NOTE: This method MUST be called during database initialization / upgrade since majority of the remaining methods rely on it.
	 */
	createTable<TValue extends GenericObject>(
		arg: StorageSchemaCreateTableArg,
	): Promise<StorageTable<TValue>>;

	/**
	 * Deletes a secondary index.
	 */
	deleteIndex(arg: StorageSchemaDeleteIndexArg): Promise<void>;

	/**
	 * Deletes an existing table.
	 */
	deleteTable(arg: StorageSchemaDeleteTableArg): Promise<void>;

	/**
	 * Returns a table handle if it exists, or null if it doesn't.
	 */
	getTable<TValue extends GenericObject>(
		arg: StorageSchemaGetTableArg,
	): Promise<StorageTable<TValue> | null>;

	/**
	 * Checks if a secondary index exists on a table.
	 */
	hasIndex(arg: StorageSchemaHasIndexArg): Promise<boolean>;

	/**
	 * Lists indexes for a table.
	 */
	listIndexes(arg: StorageSchemaListIndexesArg): Promise<ReadonlyArray<string>>;

	/**
	 * Lists all available tables.
	 */
	listTables(arg: StorageSchemaListTablesArg): Promise<ReadonlyArray<string>>;
}

export interface StorageDriverOpenOptions {
	/**
	 * What to do when a future operation attempts to open the database whilist in use.
	 *
	 * NOTE: Since this adapter only allows one db connection at a time, this may not run at all, unless something else outside this adapter attempts to open the db
	 */
	onBlocking?: (arg: {
		oldVersion: number;
		newVersion: number;
	}) => Promisable<void>;

	/**
	 * Schema upgrade callback.
	 *
	 * This is the place to create or delete tables and indexes during a
	 * versioned open.
	 */
	onUpgrade?: (arg: {
		adapter: StorageAdapter;
		oldVersion: number;
		newVersion: number;
		trx: StorageTransaction;
	}) => Promisable<void>;

	/**
	 * Target database version.
	 *
	 * If not given, use the existing database version or similar sensible default that will prevent upgrades from occuring.
	 */
	version?: number;
}

/**
 * Factory interface for opening database instances.
 *
 * Versioning and upgrade lifecycle belong here so backends can mirror the
 * IndexedDB open/versionchange flow when they support it.
 */
export interface StorageDriver {
	/**
	 * Deletes a database entirely.
	 *
	 * @throws if the database is open or another browser error
	 */
	delete(name: string): Promise<void>;

	/**
	 * Closes, and then deletes a database entirely.
	 *
	 * @throws if the database cannot be closed for some reason.
	 */
	destroy(name: string): Promise<void>;

	/**
	 * Lists existing databases.
	 *
	 * Sorting is not guaranteed.
	 */
	list(): Promise<ReadonlyArray<string>>;

	/**
	 * Opens a database connection.
	 *
	 * When a newer version is requested, the upgrade callback receives the live adapter and may create or delete schema objects there.
	 *
	 * @throws when a database with the same name is either in the process of opening or already opened.
	 */
	open(
		name: string,
		options?: StorageDriverOpenOptions,
	): Promise<StorageAdapter>;
}

/**
 * Unified storage adapter abstraction.
 *
 * This is the live database handle returned by a driver.
 */
export interface StorageAdapter {
	/**
	 * Close the active connection, aborting any transactions and preventing new ones from creation.
	 */
	close(): Promise<void>;

	// /**
	//  * Destroys the database if the backend supports deletion through the live
	//  * adapter.
	//  */
	// destroy?(): Promise<void>;

	/**
	 * Database name.
	 */
	readonly name: string;

	/**
	 * Schema interface, when supported by the backend.
	 *
	 * For KV-style backends this may still exist but reject unsupported
	 * operations depending on implementation policy.
	 */
	readonly schema: StorageSchema;

	// /**
	//  * Access a table.
	//  *
	//  * Creates a new table or returns an existing one.
	//  */
	// table<T extends GenericObject = GenericObject>(name: string): StorageTable<T>;

	/**
	 * Executes a transactional block across multiple tables.
	 *
	 * The callback should commit if it resolves and abort if it throws.
	 */
	trx<T>(
		tables: readonly [string, ...string[]],
		mode: StorageTransactionMode,
		fn: (tx: StorageTransaction) => Promisable<T>,
	): Promise<T>;

	/**
	 * Current database version.
	 *
	 * Backends without native versioning may treat this as a constant.
	 */
	readonly version: number;
}
