/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { IdbTypeDirectlyIndexable } from "../shared/types/idb";
import type { GenericObject } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	StorageAdapter,
	StorageDriver,
	StorageDriverOpenOptions,
	StorageIndex,
	StorageKeyIterableOrRange,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageSchema,
	StorageSchemaCreateIndexArg,
	StorageSchemaCreateTableArg,
	StorageSchemaDeleteIndexArg,
	StorageSchemaDeleteTableArg,
	StorageSchemaGetTableArg,
	StorageSchemaHasIndexArg,
	StorageSchemaListIndexesArg,
	StorageSchemaListTablesArg,
	StorageTable,
	StorageTransaction,
	StorageTransactionMode,
} from "./base";

const {
	DatabaseBlocked,
	DatabaseDeletionFailed,
	DatabaseOpenConflict,
	DatabaseVersionInvalid,
	ReadOnlyError,
	SecurityError,
	TransactionError,
	UpgradeError,
	QuotaExceeded,
	ConstraintViolation,
} = DrizzlidbErrorCodeEnum;

interface IdbStorageConfig {
	/** Use "strict" if the data is critical, else "relaxed" provides better performance */
	readonly durability: IDBTransactionDurability;
}

interface IdbQueryObjectParam {
	count?: number;
	direction?: "next" | "nextunique" | "prev" | "prevunique";
	query?: IDBValidKey | IDBKeyRange;
}

const openedDatabases = new Map<
	string,
	{ db: IdbStorageAdapter; state: "opened" | "closed" } | { state: "pending" }
>();

const coerceToValidKey = <T extends IdbTypeDirectlyIndexable | IDBValidKey>(
	key: T,
): T extends IdbTypeDirectlyIndexable
	? IDBValidKey
	: IdbTypeDirectlyIndexable => key as never;

const promisifyIdbRequest = <T>(
	req: IDBRequest<T>,
	errCb?: (err: DOMException, reject: (reason: unknown) => void) => void,
): Promise<T> =>
	new Promise((res, rej) => {
		req.onsuccess = () => res(req.result);

		req.onerror = (e) => {
			// Stop bubbling since we're handling it here
			e.preventDefault();
			e.stopPropagation();

			// biome-ignore lint/style/noNonNullAssertion: <req.error will be available in the error handler>
			errCb?.(req.error!, rej);

			rej(DrizzlidbError.toErr(req.error));
		};
	});

const { bound, lowerBound, upperBound } = IDBKeyRange;

const resolveStorageKeyRangeToIdbRange = (
	range?: StorageKeyRange,
): IDBKeyRange | IDBValidKey | undefined => {
	if (!range) return undefined;

	const { gt, lt, only } = range;

	if (isNotUndefined(only)) return coerceToValidKey(only);

	if (gt && lt) return bound(gt.key, lt.key, gt.open, lt.open);

	if (gt) return lowerBound(gt.key, gt.open);

	if (lt) return upperBound(lt.key, lt.open);
};

const scanUsingCursor = async function* <T extends GenericObject>(
	storeOrIndex: IDBObjectStore | IDBIndex,
	{
		direction = "next",
		limit = Infinity,
		offset = 0,
		range,
		unique,
	}: StorageScanOptions,
): AsyncGenerator<StorageRecord<T>> {
	const query = resolveStorageKeyRangeToIdbRange(range);

	const cursorDirection: IDBCursorDirection = `${direction}${unique ? "unique" : ""}`;

	let cursor = await promisifyIdbRequest(
		storeOrIndex.openCursor(query, cursorDirection),
	);

	if (cursor && offset > 0) {
		cursor.advance(offset);
		cursor = await promisifyIdbRequest(cursor.request);
	}

	let yielded = 0;

	while (cursor && yielded < limit) {
		yield {
			key: cursor.key as IdbTypeDirectlyIndexable,
			primaryKey: cursor.primaryKey as IdbTypeDirectlyIndexable,
			value: cursor.value,
		};

		yielded++;

		cursor.continue();
		cursor = await promisifyIdbRequest(cursor.request);
	}
};

const getAllKeysOrValues = async <T extends "key" | "value">({
	mode,
	options: { direction = "next", limit, offset = 0, range, unique },
	scanner,
	storeLike,
}: {
	storeLike: IDBObjectStore | IDBIndex;
	scanner: (options: StorageScanOptions) => AsyncIterable<StorageRecord<any>>;
	mode: T;
	options: StorageScanOptions;
}): Promise<T extends "key" ? IdbTypeDirectlyIndexable[] : any[]> => {
	if (limit === 0) return [];

	const query = resolveStorageKeyRangeToIdbRange(range);
	const count = isNotUndefined(limit) ? offset + limit : undefined;
	const isKeyMode = mode === "key";

	try {
		const options: IdbQueryObjectParam = {
			count,
			direction,
			query,
		};

		const res = await promisifyIdbRequest(
			/** https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/getAll#parameters.
			 *
			 * As of May 2026, only chromium supports this so for unsupported browsers, this will throw.
			 */
			// @ts-expect-error
			isKeyMode ? storeLike.getAllKeys(options) : storeLike.getAll(options),
		);

		return offset ? res.slice(offset) : res;
	} catch (e) {
		// The error wasn't from not supporting the new syntax, so rethrow it
		if (!(e instanceof DOMException) || e.name !== "DataError")
			throw DrizzlidbError.toErr(e);

		// Fallback to the more widely supported interface for Firefox and safari
		if (direction === "next") {
			const res = await promisifyIdbRequest(
				isKeyMode
					? storeLike.getAllKeys(query, count)
					: storeLike.getAll(query, count),
			);

			return offset ? res.slice(offset) : res;
		} else {
			// Fallback to cursor iteration
			const res: unknown[] = [];

			for await (const { value, key } of scanner({
				direction,
				limit,
				offset,
				range,
				unique,
			})) {
				res.push(isKeyMode ? key : value);
			}

			return res as never;
		}
	}
};

export class IdbStorageIndex<T extends GenericObject = GenericObject>
	implements StorageIndex<T>
{
	readonly keyPath: string | readonly string[];
	readonly name: string;

	readonly #idx: IDBIndex;

	constructor(idx: IDBIndex) {
		this.keyPath = idx.keyPath;
		this.name = idx.name;

		this.#idx = idx;
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return promisifyIdbRequest(
			this.#idx.count(resolveStorageKeyRangeToIdbRange(range)),
		);
	}

	async get(key: IdbTypeDirectlyIndexable): Promise<T | undefined> {
		return promisifyIdbRequest(this.#idx.get(coerceToValidKey(key)));
	}

	async getAll(options: StorageScanOptions = {}): Promise<T[]> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#idx,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<IdbTypeDirectlyIndexable[]> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#idx,
		});
	}

	async *scan(
		options: StorageScanOptions = {},
	): AsyncGenerator<StorageRecord<T>> {
		for await (const record of scanUsingCursor<T>(this.#idx, options)) {
			yield record;
		}
	}
}

export class IdbStorageTable<T extends GenericObject = GenericObject>
	implements StorageTable<T>
{
	readonly name: string;

	#objectStore: IDBObjectStore;

	constructor(objectStore: IDBObjectStore) {
		this.name = objectStore.name;

		this.#objectStore = objectStore;
	}

	async add(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		try {
			// This underlying call may synchronously throw a DOMException
			// (e.g. `ReadOnlyError`) if invoked inside a readonly transaction.
			const addRequest = this.#objectStore.add(
				value,
				isNotUndefined(key) ? coerceToValidKey(key) : key,
			);

			return promisifyIdbRequest(addRequest, (err, rej) => {
				// https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/add#exceptions
				switch (err?.name) {
					case "ConstraintError":
						return rej(
							new DrizzlidbError({
								code: ConstraintViolation,
								details: {
									constraint: "Row exists",
									key,
								},
								message:
									"Cannot replace pre-existing row. Use `.put()` instead",
								options: { cause: err },
							}),
						);
					case "DataError":
						return rej(
							new DrizzlidbError({
								code: ConstraintViolation,
								details: {
									constraint: "Bad key",
									key,
								},
								message: key
									? "Key was required but not supplied"
									: "Invalid key was supplied",
								options: { cause: err },
							}),
						);
				}
			}) as Promise<IdbTypeDirectlyIndexable>;
		} catch (e) {
			// Handle Synchronous error
			if (e instanceof DOMException) {
				switch (e.name) {
					case "ReadOnlyError":
						throw new DrizzlidbError({
							code: ReadOnlyError,
							details: { key, operation: "add", table: this.name, value },
							message: this.#getReadOnlyErrorMessage("Additions"),
							options: { cause: e },
						});
				}
			}

			throw DrizzlidbError.toErr(e);
		}
	}

	async clear(): Promise<void> {
		try {
			// Clearing an object store can synchronously throw a DOMException
			// (for example `ReadOnlyError`) when the transaction is readonly.
			const clearRequest = this.#objectStore.clear();

			return promisifyIdbRequest(clearRequest, (err, rej) => {
				switch (err.name) {
					case "ReadOnlyError":
						return rej(
							new DrizzlidbError({
								code: ReadOnlyError,
								details: { operation: "clear", table: this.name },
								message: this.#getReadOnlyErrorMessage("Full table clears"),
								options: { cause: err },
							}),
						);
				}
			});
		} catch (e) {
			if (e instanceof DOMException) {
				switch (e.name) {
					case "ReadOnlyError":
						throw new DrizzlidbError({
							code: ReadOnlyError,
							details: { operation: "clear", table: this.name },
							message: this.#getReadOnlyErrorMessage("Full table clears"),
							options: { cause: e },
						});
				}
			}

			throw DrizzlidbError.toErr(e);
		}
	}

	async count(range?: StorageKeyRange): Promise<number> {
		const countRequest = this.#objectStore.count(
			resolveStorageKeyRangeToIdbRange(range),
		);

		return promisifyIdbRequest(countRequest);
	}

	async delete(key: IdbTypeDirectlyIndexable): Promise<void> {
		try {
			// Deleting a key may synchronously throw a DOMException
			// (e.g. `ReadOnlyError`) if the transaction is readonly.
			const deletionRequest = this.#objectStore.delete(coerceToValidKey(key));

			return promisifyIdbRequest(deletionRequest, (err, rej) => {
				switch (err.name) {
					case "ReadOnlyError":
						return rej(
							new DrizzlidbError({
								code: ReadOnlyError,
								details: { key, operation: "delete", table: this.name },
								message: this.#getReadOnlyErrorMessage("Deletions"),
								options: { cause: err },
							}),
						);
				}
			});
		} catch (e) {
			if (e instanceof DOMException) {
				switch (e.name) {
					case "ReadOnlyError":
						throw new DrizzlidbError({
							code: ReadOnlyError,
							details: { key, operation: "delete", table: this.name },
							message: this.#getReadOnlyErrorMessage("Deletions"),
							options: { cause: e },
						});
				}
			}

			throw DrizzlidbError.toErr(e);
		}
	}

	async deleteMany(keys: StorageKeyIterableOrRange): Promise<void> {
		if (typeof keys === "object" && keys && Symbol.iterator in keys) {
			const promises: Promise<unknown>[] = [];

			for (const key of keys) {
				promises.push(this.delete(key));
			}

			await Promise.all(promises);

			return;
		} else {
			const query = resolveStorageKeyRangeToIdbRange(keys);

			if (!query) return;

			try {
				// Deleting by range can synchronously throw a DOMException
				// (for example `ReadOnlyError`) when invoked in a readonly trx.
				const deletionRequest = this.#objectStore.delete(query);

				return promisifyIdbRequest(deletionRequest, (err, rej) => {
					switch (err.name) {
						case "ReadOnlyError":
							return rej(
								new DrizzlidbError({
									code: ReadOnlyError,
									details: { key: keys, operation: "delete", table: this.name },
									message: this.#getReadOnlyErrorMessage("Deletions"),
									options: { cause: err },
								}),
							);
					}
				});
			} catch (e) {
				if (e instanceof DOMException) {
					switch (e.name) {
						case "ReadOnlyError":
							throw new DrizzlidbError({
								code: ReadOnlyError,
								details: { key: keys, operation: "delete", table: this.name },
								message: this.#getReadOnlyErrorMessage("Deletions"),
								options: { cause: e },
							});
					}
				}

				throw DrizzlidbError.toErr(e);
			}
		}
	}

	async get(key: IdbTypeDirectlyIndexable): Promise<T | undefined> {
		return promisifyIdbRequest(this.#objectStore.get(coerceToValidKey(key)));
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<ReadonlyArray<IdbTypeDirectlyIndexable>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async getMany(
		keys: Iterable<IdbTypeDirectlyIndexable>,
	): Promise<ReadonlyArray<T | undefined>> {
		const promises: Promise<T | undefined>[] = [];

		for (const key of keys) {
			promises.push(this.get(key));
		}

		return Promise.all(promises);
	}

	async has(key: IdbTypeDirectlyIndexable): Promise<boolean> {
		const count = await promisifyIdbRequest(
			this.#objectStore.count(coerceToValidKey(key)),
		);

		return !!count;
	}

	index<TIndex extends GenericObject = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		const idx = this.#objectStore.index(name);

		return new IdbStorageIndex(idx);
	}

	async put(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		try {
			// Putting a value may synchronously throw a DOMException
			// (for example `ReadOnlyError`) if the transaction is readonly.
			const putReq = this.#objectStore.put(
				value,
				isNotUndefined(key) ? coerceToValidKey(key) : key,
			) as IDBRequest<IdbTypeDirectlyIndexable>;

			return promisifyIdbRequest(putReq, (err, rej) => {
				switch (err.name) {
					case "ReadOnlyError":
						return rej(
							new DrizzlidbError({
								code: ReadOnlyError,
								details: { key, operation: "put", table: this.name, value },
								message: this.#getReadOnlyErrorMessage("Puts"),
								options: { cause: err },
							}),
						);
				}
			});
		} catch (e) {
			if (e instanceof DOMException) {
				switch (e.name) {
					case "ReadOnlyError":
						throw new DrizzlidbError({
							code: ReadOnlyError,
							details: { key, operation: "put", table: this.name, value },
							message: this.#getReadOnlyErrorMessage("Puts"),
							options: { cause: e },
						});
				}
			}

			throw DrizzlidbError.toErr(e);
		}
	}

	async putMany(
		entries: Iterable<{ key?: IdbTypeDirectlyIndexable; value: T }>,
	): Promise<void> {
		const promises: Promise<unknown>[] = [];

		for (const { value, key } of entries) {
			promises.push(this.put(value, key));
		}

		await Promise.all(promises);
	}

	async *scan(
		options: StorageScanOptions = {},
	): AsyncGenerator<StorageRecord<T>> {
		for await (const record of scanUsingCursor<T>(this.#objectStore, options)) {
			yield record;
		}
	}

	#getReadOnlyErrorMessage(operations: string): string {
		return `${operations} are restricted to "readwrite" transactions`;
	}
}

export class IdbStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;

	readonly #trx: IDBTransaction;

	constructor(transaction: IDBTransaction) {
		this.#trx = transaction;
		this.mode = transaction.mode as StorageTransactionMode;
	}

	get trx() {
		return this.#trx;
	}

	async abort(): Promise<void> {
		this.#trx.abort();
	}

	async commit(): Promise<void> {
		if (typeof this.#trx.commit === "function") {
			return this.#trx.commit();
		}

		// Best effort attempt to force a commit
		return new Promise((res, rej) => {
			this.#trx.oncomplete = () => res();
			this.#trx.onerror = () => rej(this.#trx.error);
			this.#trx.onabort = () => rej(this.#trx.error);

			// Resolve a new task after a few milliseconds at worst
			setTimeout(res, 10);
		});
	}

	table<T extends GenericObject = GenericObject>(
		name: string,
	): IdbStorageTable<T> {
		const objectStore = this.#trx.objectStore(name);

		const table = new IdbStorageTable<T>(objectStore);

		return table;
	}

	async waitFor<TReturnVal>(work: Promise<TReturnVal>): Promise<TReturnVal> {
		const storeName = this.#trx.objectStoreNames[0];
		if (!storeName) return work;

		let done = false;

		const poke = () => {
			if (done) return;

			try {
				const req = this.#trx.objectStore(storeName).count();

				req.onsuccess = () => {
					if (!done) poke();
				};

				req.onerror = () => {
					done = true;
				};
			} catch {
				// Transaction may already be inactive/closed.

				done = true;
			}
		};

		poke();

		try {
			return await work;
		} finally {
			done = true;
		}
	}
}

/** This should only be used in context of db upgrades */
export class IdbStorageSchema implements StorageSchema {
	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.#config = config;
		this.#db = db;
	}

	async createIndex({
		name,
		keyPath,
		table,
		options,
		trx,
	}: StorageSchemaCreateIndexArg<IdbStorageTransaction>): Promise<void> {
		this.#getObjectStore(table, trx).createIndex(name, keyPath, options);
	}

	async createTable<TValue extends GenericObject>({
		name,
		options: { autoIncrement, keyPath } = {},
		trx,
	}: StorageSchemaCreateTableArg<IdbStorageTransaction>): Promise<
		IdbStorageTable<TValue>
	> {
		this.#db.createObjectStore(name, {
			autoIncrement,
			keyPath: keyPath as string | string[] | undefined,
		});

		// Technically, I could just wrap the produced objectstor from the line above and return it. However, I also wanted to explictly thread the given transaction through it. Shouldn't break anythign relevant since this operation will throw anyway if not used within an `upgrade` transaction.
		return new IdbStorageTable<TValue>(this.#getObjectStore(name, trx));
	}

	async deleteIndex({
		name,
		table,
		trx,
	}: StorageSchemaDeleteIndexArg<IdbStorageTransaction>): Promise<void> {
		this.#getObjectStore(table, trx).deleteIndex(name);
	}

	async deleteTable({
		name,
	}: StorageSchemaDeleteTableArg<IdbStorageTransaction>): Promise<void> {
		this.#db.deleteObjectStore(name);
	}

	async getTable<TValue extends GenericObject>({
		name,
		trx,
	}: StorageSchemaGetTableArg<IdbStorageTransaction>): Promise<IdbStorageTable<TValue> | null> {
		try {
			return new IdbStorageTable<TValue>(this.#getObjectStore(name, trx));
		} catch (e) {
			if (e instanceof DOMException) {
				switch (e.name) {
					case "NotFoundError":
						return null;
				}
			}

			throw DrizzlidbError.toErr(e);
		}
	}

	async hasIndex({
		name,
		table,
		trx,
	}: StorageSchemaHasIndexArg<IdbStorageTransaction>): Promise<boolean> {
		return this.#getIndexNames(table, trx).contains(name);
	}

	async listIndexes({
		table,
		trx,
	}: StorageSchemaListIndexesArg<IdbStorageTransaction>): Promise<
		ReadonlyArray<string>
	> {
		return [...this.#getIndexNames(table, trx)];
	}

	async listTables(
		_: StorageSchemaListTablesArg<IdbStorageTransaction>,
	): Promise<ReadonlyArray<string>> {
		return [...this.#db.objectStoreNames];
	}

	#getObjectStore(
		table: string,
		trx?: IdbStorageTransaction | IDBTransaction,
	): IDBObjectStore {
		const resolvedTrx: IDBTransaction =
			(trx instanceof IdbStorageTransaction ? trx?.trx : trx) ??
			this.#db.transaction(table, "readwrite", this.#config);

		return resolvedTrx.objectStore(table);
	}

	#getIndexNames(
		table: string,
		wrappedTrx?: IdbStorageTransaction,
	): DOMStringList {
		return this.#getObjectStore(table, wrappedTrx).indexNames;
	}
}

export class IdbStorageAdapter implements StorageAdapter {
	readonly name: string;
	readonly schema: IdbStorageSchema;
	readonly version: number;

	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;
	/** Whether the underlying database is open or not */
	#isOpen = true;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.name = db.name;
		this.schema = new IdbStorageSchema(db, config);
		this.version = db.version;

		this.#config = config;
		this.#db = db;
	}

	async close(): Promise<void> {
		if (this.#isOpen) {
			this.#db.close();

			const existing = openedDatabases.get(this.name);

			if (existing) existing.state = "closed";

			this.#isOpen = false;
		}

		// Wait a bit for transactions to close
		await new Promise((res) => setTimeout(res));
	}

	async trx<TReturnVal>(
		tables: ReadonlyArray<string>,
		mode: StorageTransactionMode,
		/**
		 * NOTE: DO NOT AWAIT UNRELATED PROMISES (i.e any promise that doesn't directly come from the transaction argument), otherwise the transaction may auto-commit (and as of May 2026, this behaviour cannot be reliably controlled) and throw. */
		fn: (tx: IdbStorageTransaction) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		return new Promise((res, rej) => {
			const handleError = (err: unknown, trx?: IDBTransaction) => {
				// https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction#exceptions
				if (err instanceof DOMException) {
					switch (err.name) {
						case "NotFoundError":
							return rej(
								new DrizzlidbError({
									code: TransactionError,
									details: {
										mode,
										name: this.name,
										reason: "missing-table-or-index",
										tables,
									},
									message: "One or more tables or indexes are missing",
									options: { cause: err },
								}),
							);
						case "InvalidStateError":
							return rej(
								new DrizzlidbError({
									code: TransactionError,
									details: {
										mode,
										name: this.name,
										reason: "db-closed",
										tables,
									},
									message: "The database was closed beforehand",
									options: { cause: err },
								}),
							);
						case "QuotaExceededError":
							return rej(
								new DrizzlidbError({
									code: QuotaExceeded,
									message: "Storage quota exceeded",
									options: { cause: err },
								}),
							);
						default:
							return rej(DrizzlidbError.toErr(err));
					}
				} else {
					// This is an error from user code rather than indexeddb, so abort the transaction
					try {
						trx?.abort();
					} catch {}
				}

				return rej(DrizzlidbError.toErr(err));
			};

			try {
				const rawTrx = this.#db.transaction(tables, mode, this.#config);

				const trx = new IdbStorageTransaction(rawTrx);

				// Assuming we only `await` the transaction argument, there should be no risk of auto-commits
				fn(trx)
					.then((result) => {
						rawTrx.oncomplete = () => res(result);
					})
					.catch((e) => handleError(e, rawTrx));

				rawTrx.onabort = () => handleError(rawTrx.error, rawTrx);

				rawTrx.onerror = () => handleError(rawTrx.error, rawTrx);
			} catch (e) {
				handleError(e);
			}
		});
	}
}

export class IdbStorageDriver implements StorageDriver {
	readonly #config: IdbStorageConfig;
	readonly #factory: IDBFactory;
	readonly #supportsDatabaseListGetter: boolean;

	constructor(
		idbFactory: IDBFactory = indexedDB,
		config?: Partial<IdbStorageConfig>,
	) {
		this.#config = { durability: "default", ...config };
		this.#factory = idbFactory;
		this.#supportsDatabaseListGetter =
			typeof this.#factory.databases === "function";
	}

	async delete(name: string): Promise<void> {
		const existing = openedDatabases.get(name);

		if (existing?.state === "pending")
			throw new DrizzlidbError({
				code: DatabaseDeletionFailed,
				details: { db: name, reason: "blocked" },
				message: "Wait until the database is completely opened before deleting",
			});

		if (this.#supportsDatabaseListGetter) {
			return new Promise((res, rej) => {
				const deletionRequest = this.#factory.deleteDatabase(name);

				deletionRequest.onsuccess = () => {
					openedDatabases.delete(name);

					res();
				};

				deletionRequest.onerror = () =>
					rej(
						new DrizzlidbError({
							code: DatabaseDeletionFailed,
							details: { db: name, reason: "unknown" },
							message: deletionRequest.error?.message ?? DatabaseDeletionFailed,
							options: { cause: deletionRequest.error },
						}),
					);

				deletionRequest.onblocked = () =>
					rej(
						new DrizzlidbError({
							code: DatabaseDeletionFailed,
							details: { db: name, reason: "blocked" },
							message: DatabaseDeletionFailed,
						}),
					);
			});
		} else {
			const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

			return IDB_ES2020_FALLBACK.forgetDb(name);
		}
	}

	async destroy(name: string): Promise<void> {
		const data = openedDatabases.get(name);

		if (data && data.state !== "pending") {
			await data.db.close();
		}

		await this.delete(name);
	}

	async list(): Promise<ReadonlyArray<string>> {
		try {
			if (this.#supportsDatabaseListGetter) {
				// See exceptions here: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases#exceptions
				const databases = await this.#factory.databases();

				const dbNames = databases.reduce<string[]>((names, { name }) => {
					if (name) names.push(name);

					return names;
				}, []);

				return dbNames;
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				return IDB_ES2020_FALLBACK.getDbList().map((val) => val.name);
			}
		} catch (e) {
			if (e instanceof DOMException) {
				if (e.name === "SecurityError")
					throw new DrizzlidbError({
						code: SecurityError,
						message: e.message,
					});
			}
			throw DrizzlidbError.toErr(e);
		}
	}

	async open(
		name: string,
		{
			onBlocking,
			onUpgrade,
			version: versionToOpen,
		}: StorageDriverOpenOptions = {},
	): Promise<IdbStorageAdapter> {
		const pending = openedDatabases.get(name);

		if (pending && pending.state !== "closed") {
			throw new DrizzlidbError({
				code: DatabaseOpenConflict,
				details: { db: name, state: pending.state },
				message: `Database already exists with state: ${pending.state}. Consider calling '.close()' on it first`,
			});
		}

		openedDatabases.set(name, { state: "pending" });

		try {
			const isVersionToOpenExplictlyGiven = typeof versionToOpen === "number";

			const storedDbVersion = await this.#getStoredDbVersion(name);

			if (isVersionToOpenExplictlyGiven) {
				if (versionToOpen < 1)
					throw new DrizzlidbError({
						code: DatabaseVersionInvalid,
						details: {
							minExpected: 1,
							used: versionToOpen,
						},
						message: "Cannot open a database with a version lower than 1",
					});

				if (versionToOpen < storedDbVersion)
					throw new DrizzlidbError({
						code: DatabaseVersionInvalid,
						details: { minExpected: storedDbVersion, used: versionToOpen },
						message:
							"Cannot open a database with a lower version than what exists",
					});

				if (!Number.isFinite(versionToOpen) || !Number.isInteger(versionToOpen))
					throw new DrizzlidbError({
						code: DatabaseVersionInvalid,
						details: {
							minExpected: 1,
							used: versionToOpen,
						},
						message:
							"Cannot open a database with a non-finite or fractional number",
					});
			}

			const shouldUpgrade = isVersionToOpenExplictlyGiven
				? versionToOpen > storedDbVersion
				: // If the db doesn't exist underneath, then an upgrade SHOULD happen, else it will default to the underlying version.
					!(await this.list().then((list) => list.includes(name)));

			const openDbRequest = this.#factory.open(name, versionToOpen);

			return new Promise<IdbStorageAdapter>((res, rej) => {
				const attachSharedDbHandlers = (
					db: IDBDatabase,
					wrappedDb: IdbStorageAdapter,
				) => {
					db.onclose = () =>
						openedDatabases.set(name, {
							db: wrappedDb,
							state: "closed",
						});

					db.onversionchange = ({ newVersion, oldVersion }) =>
						onBlocking?.({
							newVersion: newVersion ?? versionToOpen ?? oldVersion,
							oldVersion,
						});
				};

				const fail = (err: DrizzlidbError) => {
					openedDatabases.delete(name);
					rej(err);
				};

				const rememberDbFallback = (version = 1) =>
					!this.#supportsDatabaseListGetter &&
					import("./idb-es2020-fallback").then(({ IDB_ES2020_FALLBACK }) =>
						IDB_ES2020_FALLBACK.rememberDb({
							name,
							version,
						}),
					);

				openDbRequest.onsuccess = () => {
					const { result: db } = openDbRequest;

					if (!shouldUpgrade) {
						const wrappedDb = new IdbStorageAdapter(db, this.#config);

						openedDatabases.set(name, {
							db: wrappedDb,
							state: "opened",
						});

						attachSharedDbHandlers(db, wrappedDb);

						rememberDbFallback(versionToOpen);

						return res(wrappedDb);
					}
				};

				openDbRequest.onupgradeneeded = async ({ newVersion, oldVersion }) => {
					const { result: db, transaction } = openDbRequest;

					if (!shouldUpgrade || !transaction) return;

					try {
						const wrappedDb = new IdbStorageAdapter(db, this.#config);

						transaction.oncomplete = () => {
							openedDatabases.set(name, {
								db: wrappedDb,
								state: "opened",
							});

							rememberDbFallback(versionToOpen);

							return res(wrappedDb);
						};

						transaction.onabort = () => {
							const { error } = transaction;

							switch (error?.name) {
								case "QuotaExceededError":
									return fail(
										new DrizzlidbError({
											code: QuotaExceeded,
											message: "Storage quota exceeded",
										}),
									);

								default:
									return fail(
										new DrizzlidbError({
											code: UpgradeError,
											details: {
												db: name,
												version: { new: newVersion, old: oldVersion },
											},
											message: "Database upgrade aborted",
										}),
									);
							}
						};

						attachSharedDbHandlers(db, wrappedDb);

						await onUpgrade?.({
							adapter: wrappedDb,
							newVersion: newVersion ?? versionToOpen ?? oldVersion,
							oldVersion,
							trx: new IdbStorageTransaction(transaction),
						});
					} catch (e) {
						fail(
							new DrizzlidbError({
								code: UpgradeError,
								details: {
									db: name,
									version: { new: newVersion, old: oldVersion },
								},
								message: DrizzlidbError.toStr(e),
							}),
						);
					}
				};

				openDbRequest.onblocked = ({ newVersion, oldVersion }) =>
					fail(
						new DrizzlidbError({
							code: DatabaseBlocked,
							details: {
								db: name,
								version: { new: newVersion, old: oldVersion },
							},
							message: "Database blocked",
						}),
					);

				openDbRequest.onerror = () =>
					fail(DrizzlidbError.toErr(openDbRequest.error));
			});
		} catch (e) {
			openedDatabases.delete(name);

			throw e;
		}
	}

	async #getStoredDbVersion(dbName: string): Promise<number> {
		if (this.#supportsDatabaseListGetter) {
			// Since the actual minimum valid db version is 1, intializing this variable to a value of 0 ensures that if db that doesn't exist, the upgrade WILL always occur.
			let storedVersion = 0;

			const dbs = await this.#factory.databases();

			for (const { name, version } of dbs) {
				if (dbName === name && version) {
					storedVersion = version;

					break;
				}
			}

			return storedVersion;
		} else {
			return import("./idb-es2020-fallback").then(({ IDB_ES2020_FALLBACK }) =>
				IDB_ES2020_FALLBACK.getDbVersion(this.#factory, dbName),
			);
		}
	}
}
