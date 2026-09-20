import type { Promisable } from "type-fest";
import type { AtLeastOne } from "@/shared/types/util";
import type {
	AdapterCompatibleValue,
	AdapterValidKey,
} from "../shared/types/adapter";

export type StorageTableRow = Record<string, AdapterCompatibleValue>;

export type ReadonlyStorageTableRow = Readonly<
	Record<string, AdapterCompatibleValue>
>;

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

export type StorageKeyPath = AtLeastOne<string>;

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

	/**
	 * Match exactly one key.
	 *
	 * When set, `gt` and `lt` are ignored.
	 */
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
	 * When true, the implementation omits row values from emitted records.
	 *
	 * Only affects `.scan()`. Methods like `.getAll()` and `.getAllKeys()` ignore
	 * this flag and always return the mode-appropriate data.
	 */
	readonly keysOnly?: TKeysOnly;

	/**
	 * Maximum number of matching records to emit.
	 *
	 * When `0`, no records are emitted.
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
	 * When true, skips adjacent records with duplicate index keys during iteration.
	 *
	 * This mirrors the `nextunique`/`prevunique` cursor direction in IndexedDB.
	 * It does NOT enforce uniqueness on the index itself.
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
 * For table scans, `key` and `primaryKey` are the same (the row's primary key).
 * For index scans, `key` is the index key and `primaryKey` is the row's primary key.
 * When `keysOnly` is true, `value` is omitted.
 */
export type StorageRecord<
	T extends ReadonlyStorageTableRow,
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
 * The main read/write access point for a logical collection.
 */
export interface StorageTable<
	T extends ReadonlyStorageTableRow = ReadonlyStorageTableRow,
> {
	/**
	 * Inserts a row if the key does not already exist.
	 *
	 * @returns the resulting primary key. Useful when relying on auto-incremented keys.
	 *
	 * @throws `DrizzlidbError` with `ConstraintViolation` if a row with the same primary key already exists.
	 * @throws `DrizzlidbError` with `TransactionError` if the transaction is readonly or inactive.
	 */
	add(row: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Inserts the given rows if their respective keys don't exist.
	 *
	 * @returns the resulting keys in insertion order.
	 *
	 * @throws `DrizzlidbError` with `ConstraintViolation` if any row has a duplicate primary key.
	 *         The transaction will abort and roll back all inserts.
	 */
	addMany(
		entries: ReadonlyArray<{ key?: StorageKey; row: T }>,
	): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Removes every row from the table.
	 *
	 * When called on an empty table, this is a no-op.
	 */
	clear(): Promise<void>;

	/**
	 * Counts rows that match the provided range.
	 *
	 * If no range is given, returns the total number of rows in the table.
	 * @returns `0` when no rows match.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Deletes a row by primary key.
	 *
	 * If no row exists for the given key, this is a no-op.
	 */
	delete(key: StorageKey): Promise<void>;

	/**
	 * Deletes all rows matching the given primary keys.
	 *
	 * Keys that don't exist are silently ignored.
	 */
	deleteMany(keys: ReadonlyArray<StorageKey>): Promise<void>;

	/**
	 * Deletes all rows matching the given range.
	 *
	 * When called without a range, clears the entire table (equivalent to `.clear()`).
	 * If no rows match the range, this is a no-op.
	 */
	deleteRange(range?: StorageKeyRange): Promise<void>;

	/**
	 * Retrieves a row by primary key.
	 *
	 * @returns `undefined` if no row exists for the given key.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves all rows matching the options.
	 *
	 * @returns an empty array when no rows match.
	 */
	getAll(options?: StorageScanOptions): Promise<ReadonlyArray<T>>;

	/**
	 * Retrieves all primary keys for rows matching the options.
	 *
	 * @returns an empty array when no rows match.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Retrieves all rows for the given primary keys in request order.
	 *
	 * Keys that don't exist yield `undefined` at the corresponding position.
	 */
	getMany(
		keys: ReadonlyArray<StorageKey>,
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
	index<TIndex extends ReadonlyStorageTableRow = T>(
		name: string,
	): StorageIndex<TIndex>;

	/**
	 * Table name.
	 */
	readonly name: string;

	/**
	 * Stores or replaces a row (upsert).
	 *
	 * If a row with the given key already exists, it is replaced.
	 * If no key is provided and the table uses auto-increment, a key is generated.
	 *
	 * @returns the resulting primary key.
	 *
	 * @throws `DrizzlidbError` with `ConstraintViolation` if a unique index constraint is violated.
	 */
	put(row: T, key?: StorageKey): Promise<StorageKey>;

	/**
	 * Stores or replaces many rows (batch upsert).
	 *
	 * @returns the resulting primary keys in insertion order.
	 *
	 * @throws `DrizzlidbError` with `ConstraintViolation` if any unique index constraint is violated.
	 *         The transaction will abort and roll back all changes.
	 */
	putMany(
		entries: ReadonlyArray<{ key?: StorageKey; row: T }>,
	): Promise<ReadonlyArray<StorageKey>>;

	/**
	 * Streams rows matching the given options via cursor-based iteration.
	 *
	 * Records are emitted in key order according to the scan direction.
	 * When `keysOnly` is true, the `value` field is omitted from emitted records.
	 */
	scan<TKeysOnly extends boolean = false>(
		options?: StorageScanOptions<TKeysOnly>,
	): AsyncIterable<StorageRecord<T, TKeysOnly>>;
}

/**
 * Secondary index abstraction.
 *
 * Same query shape as tables, but keyed by the index key.
 */
export interface StorageIndex<
	T extends ReadonlyStorageTableRow = ReadonlyStorageTableRow,
> {
	/**
	 * Counts records that match the provided range.
	 *
	 * @returns `0` when no records match.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
	 */
	count(range?: StorageKeyRange): Promise<number>;

	/**
	 * Retrieves the first matching record by index key.
	 *
	 * @returns `undefined` when no record matches.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
	 */
	get(key: StorageKey): Promise<T | undefined>;

	/**
	 * Retrieves all matching rows eagerly.
	 *
	 * @returns an empty array when no records match.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
	 */
	getAll(options?: StorageScanOptions): Promise<T[]>;

	/**
	 * Retrieves all matching keys eagerly.
	 *
	 * @returns an empty array when no records match.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
	 */
	getAllKeys(options?: StorageScanOptions): Promise<StorageKey[]>;

	/**
	 * Retrieves all rows for the given index keys in request order.
	 *
	 * Keys that don't exist yield `undefined` at the corresponding position.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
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
	 * Streams matching records from the index via cursor-based iteration.
	 *
	 * Each emitted record includes the index key as `key` and the row's primary key as `primaryKey`.
	 * Records are emitted in index key order according to the scan direction.
	 * Rows with `null` or `undefined` in the indexed column are excluded.
	 * When `keysOnly` is true, the `value` field is omitted from emitted records.
	 */
	scan<TKeysOnly extends boolean = false>(
		options?: StorageScanOptions<TKeysOnly>,
	): AsyncIterable<StorageRecord<T, TKeysOnly>>;
}

/**
 * Transaction context.
 *
 * All table access inside the callback should be bound to this transaction.
 * Once committed or aborted, the transaction is permanently ended and no
 * further operations are allowed.
 */
export interface StorageTransaction {
	/**
	 * Aborts the transaction and reverts all changes made within it.
	 *
	 * @throws `DrizzlidbError` with `TransactionError` if the transaction has
	 *         already been aborted or committed.
	 */
	abort(reason?: unknown): Promise<void>;

	/**
	 * Commits all changes and ends the transaction.
	 *
	 * @throws `DrizzlidbError` with `TransactionError` if the transaction has
	 *         already been committed or aborted.
	 */
	commit(): Promise<void>;

	/**
	 * Transaction mode.
	 */
	readonly mode: StorageTransactionMode;

	/**
	 * Retrieves a table handle within the active transaction.
	 *
	 * @throws `DrizzlidbError` with `TransactionError` if the transaction has
	 *         ended (aborted or committed), or if the table is not in scope
	 *         for this transaction.
	 */
	table<T extends ReadonlyStorageTableRow = ReadonlyStorageTableRow>(
		name: string,
	): StorageTable<T>;

	/**
	 * Keeps the transaction alive while an external promise settles.
	 *
	 * Required for backends with auto-committing transactions (e.g. IndexedDB)
	 * where the transaction may commit if no requests are pending. The
	 * implementation pokes the backend periodically to prevent this.
	 *
	 * For backends without auto-commit, the promise is returned as-is.
	 *
	 * NOTE: Only use this for promises that are unrelated to the transaction itself, otherwise behaviour is undefined.
	 *
	 * @throws `DrizzlidbError` with `TransactionError` if the transaction has
	 *         already been aborted or committed.
	 */
	waitFor<TReturnVal>(promise: Promise<TReturnVal>): Promise<TReturnVal>;
}

/** Shared option config between index and primary keys */
export type StorageSchemaIndexLikeOptions = AtLeastOne<string>;

interface PathData {
	/** An array of key paths that will be stored within. */
	pathData: StorageSchemaIndexLikeOptions;
}

export interface StorageSchemaIndexOptions extends PathData {
	/**
	 * Whether array values should expand into multiple index entries.
	 *
	 * This mirrors IndexedDB multiEntry behavior.
	 */
	multiEntry?: boolean;

	/** Whether duplicate index keys are forbidden. */
	unique?: boolean;
}

export interface StorageSchemaPrimaryKeyOptions extends PathData {
	/**
	 * Indexes always require at least one key path; out-of-line (empty
	 * `pathData`) stores are not supported.
	 */

	/** Whether keys should auto-increment. */
	autoIncrement?: boolean;
}

/**
 * Schema management layer.
 *
 * This is the place for table and index creation/deletion during upgrades.
 * Most methods accept an optional transaction argument to avoid creating
 * unnecessary transactions.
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
	 * If an index with the same name already exists, this is a no-op.
	 *
	 * Must be called during a database upgrade (inside `onUpgrade`).
	 *
	 * @throws `DrizzlidbError` with `AdapterError` if the table does not exist.
	 */
	createIndex(arg: StorageSchemaCreateIndexArg): Promise<void>;

	/**
	 * Creates a new table.
	 *
	 * If a table with the same name already exists, this is a no-op.
	 *
	 * Must be called during a database upgrade (inside `onUpgrade`).
	 */
	createTable(arg: StorageSchemaCreateTableArg): Promise<void>;

	/**
	 * Deletes a secondary index.
	 *
	 * If the index does not exist, this is a no-op.
	 */
	deleteIndex(arg: StorageSchemaDeleteIndexArg): Promise<void>;

	/**
	 * Deletes an existing table.
	 *
	 * If the table does not exist, this is a no-op.
	 */
	deleteTable(arg: StorageSchemaDeleteTableArg): Promise<void>;

	/**
	 * Checks whether a secondary index exists on a table.
	 */
	hasIndex(arg: StorageSchemaHasIndexArg): Promise<boolean>;

	/**
	 * Checks whether a table exists in the database.
	 */
	hasTable(arg: StorageSchemaGetTableArg): Promise<boolean>;

	/**
	 * Lists index names for a table.
	 *
	 * @returns an empty array if the table has no indexes or does not exist.
	 */
	listIndexes(arg: StorageSchemaListIndexesArg): Promise<ReadonlyArray<string>>;

	/**
	 * Lists all available tables.
	 *
	 * @returns an empty array if no tables exist.
	 */
	listTables(arg: StorageSchemaListTablesArg): Promise<ReadonlyArray<string>>;
}

type SharedBlockEventContext =
	| {
			/** The cause of the block is a database deletion request */
			reason: "delete";

			/** The version of the database being deleted */
			version: number;
	  }
	| {
			/** The cause of the block is a database upgrade request */
			reason: "upgrade";

			/** The new version to upgrade to */
			newVersion: number;

			/** The old version of the database */
			oldVersion: number;
	  };

type OnBlockedEventContext = SharedBlockEventContext & {
	/** Abort the open attempt. Rejects the open() promise. */
	cancel: () => Promise<void>;
};

type OnBlockingEventContext = SharedBlockEventContext & {
	/** Close the current connection to allow the upgrade to proceed. */
	close: () => Promise<void>;
};

export interface StorageDriverOpenOptions {
	/**
	 * Called when an open or deletion is blocked by connections still holding the database.
	 *
	 * The open / deletion stays pending until the blocking connections close, an error occurs, or `cancel()` is called to abandon it.
	 */
	onBlocked?: (ctx: OnBlockedEventContext) => Promisable<void>;

	/**
	 * Called on a connection when another connection wants to upgrade the database to a higher version or delete it.
	 *
	 * Close the connection via `close()` so the upgrade can proceed. If it stays open, the upgrade's open request fires `onBlocked`.
	 */
	onBlocking?: (ctx: OnBlockingEventContext) => Promisable<void>;

	/**
	 * Schema upgrade callback, called when the requested version exceeds the stored version. The only place tables and indexes can be created or deleted.
	 *
	 * Keep it idempotent: it can rerun for the same versions after a failed upgrade, or concurrently from another tab.
	 */
	onUpgrade?: (ctx: {
		adapter: StorageAdapter;
		trx: StorageTransaction;
		newVersion: number;
		oldVersion: number;
	}) => Promisable<void>;

	/**
	 * Target database version; a positive integer.
	 *
	 * Above the stored version → upgrade to it. Omitted → open at the existing version, or version 1 if the database doesn't exist yet.
	 */
	version?: number;
}

/**
 * Opens, lists, and deletes databases.
 *
 * Follows IndexedDB's connection model: multiple connections to one database can coexist at the same version; version upgrades are exclusive and negotiated via `onBlocking`/`onBlocked`.
 */
export interface StorageDriver {
	/**
	 * Deletes a database by name.
	 *
	 * If connections are open, `onBlocking` (reason: "delete") fires on them;
	 * if they remain open, the delete fires `onBlocked` and stays pending until
	 * they close or `cancel()` is called. Rejects on a deletion error or cancel.
	 */
	delete(name: string): Promise<void>;

	/**
	 * Closes every connection (including in-flight opens once they settle), then deletes the database.
	 */
	destroy(name: string): Promise<void>;

	/**
	 * Lists names of existing databases.
	 *
	 * Sorting is not guaranteed.
	 */
	list(): Promise<ReadonlyArray<string>>;

	/**
	 * Opens a database connection.
	 *
	 * Any number of connections to one database can be open at once. Opening above the stored version upgrades the schema: existing connections receive `onBlocking`, and once they close, `onUpgrade` runs with a live adapter and upgrade transaction.
	 *
	 * @throws {DrizzlidbError} when opening below the stored version, or while the database is pending deletion.
	 */
	open(
		name: string,
		options?: StorageDriverOpenOptions,
	): Promise<StorageAdapter>;
}

/**
 * Live database handle returned by a driver.
 *
 * Provides transactional access to tables and schema management.
 */
export interface StorageAdapter {
	/**
	 * Closes the connection, waiting for in-flight transactions to complete.
	 *
	 * Once closed, no new transactions can be started.
	 */
	close(): Promise<void>;

	/**
	 * Whether the connection is open and usable.
	 *
	 * Once closed, this is permanently `false`.
	 */
	readonly isOpen: boolean;

	/**
	 * Database name.
	 */
	readonly name: string;

	/**
	 * Schema management interface.
	 */
	readonly schema: StorageSchema;

	/**
	 * Executes a transactional block across the given tables.
	 *
	 * The callback receives a transaction handle. If the callback resolves,
	 * the transaction commits. If it throws, the transaction aborts and all
	 * changes are rolled back.
	 *
	 * **Important:** Do not await promises unrelated to the transaction
	 * argument inside the callback. In backends with auto-committing
	 * transactions (IndexedDB), doing so may cause the transaction to commit
	 * prematurely. Use `tx.waitFor()` to keep the transaction alive across
	 * external promises.
	 *
	 * Readonly transactions may run concurrently. Only a single readwrite transaction may run at any moment.
	 */
	trx<T>(
		tables: AtLeastOne<string>,
		mode: StorageTransactionMode,
		fn: (tx: StorageTransaction) => Promise<T>,
	): Promise<T>;

	/**
	 * Current database version.
	 */
	readonly version: number;
}
