/* eslint-disable @typescript-eslint/no-explicit-any */

import type { ColumnTypeEnum } from "@repo/shared/column";
import type { Promisable } from "type-fest";
import type { AdapterValidKey } from "../shared/types/adapter";
import type { GenericObject } from "../shared/types/util";

/**
 * Key type compatible with IndexedDB structured clone keys.
 *
 * This is the primary key domain used by the abstraction layer.
 */
type StorageKey = AdapterValidKey;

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

export type StorageKeyPath = string | string[];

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
export interface StorageScanOptions<TKeysOnly extends boolean = false> {
	/**
	 * Scan direction.
	 *
	 * Defaults to forward traversal.
	 */
	readonly direction?: StorageScanDirection;

	/**
	 * When true, the implementation may omit values from emitted records.
	 *
	 * NOTE: Only useful in `.scan()`
	 */
	readonly keysOnly?: TKeysOnly;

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
export type StorageRecord<
	T extends GenericObject,
	TKeysOnly extends boolean,
> = {
	/** The scanned key, or the index key when iterating an index. */
	readonly key: StorageKey;

	/** The primary key for the underlying record */
	readonly primaryKey: StorageKey;
} & (TKeysOnly extends false
	? {
			/** The stored value, when values are included in the scan. */
			readonly value: T;
		}
	: {
			/** `undefined` */
			readonly value?: unknown;
		});

/** For the `...many` variant args  */
export type StorageKeyIterableOrRange = Iterable<StorageKey> | StorageKeyRange;

/**
 * Table abstraction (primary storage unit).
 *
 * This is the main read/write access point for a logical collection.
 */
export interface StorageTable<T extends GenericObject = GenericObject> {
	/**
	 * Inserts a row if the key does not already exist.
	 *
	 * @returns the resulting primary key. Useful if you didn't pass in an explicit key (relying on auto-incremented keys for instance).
	 *
	 * @throws if a row with the same primary key exists.
	 */
	add(row: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Inserts the given rows if their respective keys don't exist.
	 *
	 * @returns the resulting keys in insertion order.
	 *
	 * @throws if **any** row with the same primary key exists.
	 */
	addMany(
		...entries: ReadonlyArray<{ key?: StorageKey; row: T }>
	): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Removes every row from the table.
	 *
	 * Similar to `.deleteRange()` when called without any arguments.
	 */
	clear(): Promise<void>;

	/**
	 * Counts rows that match the provided range.
	 *
	 * If no range is given, returns the number of all rows in the table.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Deletes a row by primary key.
	 */
	delete(key: StorageKey): Promise<void>;

	/**
	 * Deletes all rows matching the given primary keys.
	 *
	 * May be more efficient than multiple calls of `.delete()`.
	 */
	deleteMany(...keys: ReadonlyArray<StorageKey>): Promise<void>;

	/**
	 * Deletes all row matching the given range.
	 */
	deleteRange(range?: StorageKeyRange): Promise<void>;

	/**
	 * Retrieves a row by primary key.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves all rows matching the options.
	 */
	getAll(options?: StorageScanOptions): Promise<ReadonlyArray<T>>;

	/**
	 * Retrieves all primary keys for rows matching the options.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Retrieves all rows for the given primary keys in request order.
	 */
	getMany(
		...keys: ReadonlyArray<StorageKey>
	): Promise<ReadonlyArray<T | undefined>>;

	/**
	 * Checks whether a row for a primary key exists.
	 */
	has(key: StorageKey): Promise<boolean>;

	/**
	 * Retrieves a secondary index handle.
	 *
	 * @throws if the index doesn't exist
	 */
	index<TIndex extends GenericObject = T>(name: string): StorageIndex<TIndex>;

	/**
	 * Table name.
	 */
	readonly name: string;

	/**
	 * Stores or replaces a row.
	 *
	 * @returns the resulting primary key.
	 */
	put(row: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Stores or replaces many rows.
	 *
	 * @returns the resulting primary keys in insertion order
	 *
	 * It may be more efficient than multiple calls to `.put()`.
	 */
	putMany(
		entries: ReadonlyArray<{ key?: StorageKey; row: T }>,
	): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Streams rows matching the given options.
	 */
	scan<TKeysOnly extends boolean = false>(
		options?: StorageScanOptions<TKeysOnly>,
	): AsyncIterable<StorageRecord<T, TKeysOnly>>;
}

/**
 * Secondary index abstraction.
 *
 * This exposes a similar query shape as tables, but keyed by the index key.
 */
export interface StorageIndex<T extends GenericObject = GenericObject> {
	/**
	 * Counts records that match the provided range.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Retrieves the first matching record by index key.
	 *
	 * NOTE: Skips rows with null values in the indexed column.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves all matching rows eagerly.
	 *
	 * NOTE: Skips rows with null values in the indexed column.
	 */
	getAll(options?: StorageScanOptions): Promise<T[]>;

	/**
	 * Retrieves all matching keys eagerly.
	 *
	 * NOTE: Skips rows with null values in the indexed column.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<StorageKey[]>;

	/**
	 * Retrieves all rows for the given keys in request order.
	 *
	 * NOTE: Skips rows with null values in the indexed column.
	 */
	getMany(
		...keys: ReadonlyArray<StorageKey>
	): Promise<ReadonlyArray<T | undefined>>;

	/** The key path of the index */
	keyPath: string | ReadonlyArray<string>;

	/**
	 * Index name.
	 */
	readonly name: string;

	/**
	 * Streams matching records from the index.
	 *
	 * Each emitted record includes the primary key alongside the index key.
	 */
	scan<TKeysOnly extends boolean = false>(
		options?: StorageScanOptions<TKeysOnly>,
	): AsyncIterable<StorageRecord<T, TKeysOnly>>;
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
	 *
	 * @throws if the table is not in scope for the transaction.
	 */
	table<T extends GenericObject = GenericObject>(name: string): StorageTable<T>;

	/** For implementations that have uncontrollable auto-commiting transactions like indexedDB. Otherwise, the promise should be returned as-is.
	 *
	 * NOTE: Only use this when necessary since implementations will likely be expensive in order to stave off auto-committing.
	 *
	 * @throws if the transaction has been aborted or committed BEFORE this method is called
	 */
	waitFor<TReturnVal>(promise: Promise<TReturnVal>): Promise<TReturnVal>;
}

type NonObjectColumnType = Exclude<
	ColumnTypeEnum,
	| typeof ColumnTypeEnum.Array
	| typeof ColumnTypeEnum.Custom
	| typeof ColumnTypeEnum.Json
>;

export type StorageSchemaColumnType =
	| {
			readonly column:
				| typeof ColumnTypeEnum.Array
				| typeof ColumnTypeEnum.Json
				| typeof ColumnTypeEnum.Custom;
			readonly nested: ReadonlyArray<NonObjectColumnType>;
	  }
	| {
			readonly column: Exclude<
				ColumnTypeEnum,
				| typeof ColumnTypeEnum.Array
				| typeof ColumnTypeEnum.Json
				| typeof ColumnTypeEnum.Custom
			>;

			readonly nested?: never;
	  }
	| {
			readonly column: ColumnTypeEnum;
			readonly nested: ReadonlyArray<NonObjectColumnType>;
	  };

/** Shared option config between index and primary keys */
export type StorageSchemaIndexLikeOptions =
	| {
			readonly kind: "single";

			/** A single idb-compliant keypath for non-composite indexes or primary keys */
			readonly keyPath: string;

			/** The data type(s) the column will handle.
			 *
			 * Needed for specific optimizations.
			 */
			readonly type: StorageSchemaColumnType;
	  }
	| {
			readonly kind: "composite";

			/** An array idb-compliant keypath for composite indexes or primary keys */
			readonly keyPath: ReadonlyArray<string>;

			/** The data types the column will handle.
			 *
			 * Needed for specific optimizations.
			 */
			readonly type: ReadonlyArray<StorageSchemaColumnType>;
	  };

export type StorageSchemaIndexOptions = StorageSchemaIndexLikeOptions & {
	/**
	 * Whether array values should expand into multiple index entries.
	 *
	 * This mirrors IndexedDB multiEntry behavior.
	 */
	multiEntry?: boolean;

	/** Whether duplicate index keys are forbidden. */
	unique?: boolean;
};

export type StorageSchemaPrimaryKeyOptions = StorageSchemaIndexLikeOptions & {
	/** Whether keys should auto-increment. */
	autoIncrement?: boolean;
};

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
	name: string;
	options: StorageSchemaIndexOptions;
	table: string;
	trx?: T;
}

export interface StorageSchemaCreateTableArg<
	T extends StorageTransaction = StorageTransaction,
> {
	name: string;
	options: StorageSchemaPrimaryKeyOptions;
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
	 *
	 * If an index already exists, this does nothing.
	 *
	 * NOTE: This method MUST be called during database initialization / upgrade since majority of the remaining methods rely on it.
	 */
	createIndex(arg: StorageSchemaCreateIndexArg): Promise<void>;

	/**
	 * Creates a new table.
	 *
	 * If a table already exists, this does nothing.
	 *
	 * NOTE: This method MUST be called during database initialization / upgrade since majority of the remaining methods rely on it.
	 */
	createTable(arg: StorageSchemaCreateTableArg): Promise<void>;

	/**
	 * Deletes a secondary index.
	 *
	 * If an index deos not exist, this does nothing.
	 */
	deleteIndex(arg: StorageSchemaDeleteIndexArg): Promise<void>;

	/**
	 * Deletes an existing table.
	 *
	 * If a table does not exist, this does nothing.
	 */
	deleteTable(arg: StorageSchemaDeleteTableArg): Promise<void>;

	/**
	 * Checks if a secondary index exists on a table.
	 */
	hasIndex(arg: StorageSchemaHasIndexArg): Promise<boolean>;

	/**
	 * Checks if a table exists on a table.
	 */
	hasTable(arg: StorageSchemaGetTableArg): Promise<boolean>;

	/**
	 * Lists index names for a table.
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
	 * @throws if the database is open
	 */
	delete(name: string): Promise<void>;

	/**
	 * Closes, waiting for transactions to complete, and then deletes a database entirely.
	 *
	 * @throws if the database cannot be closed for some reason.
	 */
	destroy(name: string): Promise<void>;

	/**
	 * Lists existing database names.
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
	 * Close the active connection, waiting for any transactions to complete and preventing new ones from creation.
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
		fn: (tx: StorageTransaction) => Promise<T>,
	): Promise<T>;

	/**
	 * Current database version.
	 *
	 * Backends without native versioning may treat this as a constant.
	 */
	readonly version: number;
}
