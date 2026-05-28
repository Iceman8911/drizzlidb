/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */
import type { Promisable } from "type-fest";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { IdbTypeDirectlyIndexable } from "../shared/types/idb";
import type { GenericObject } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	StorageAdapter,
	StorageDriver,
	StorageDriverOpenOptions,
	StorageIndex,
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
	StorageTableArgForMultiMethodVariant,
	StorageTransaction,
	StorageTransactionMode,
} from "./base";

const {
	DatabaseBlocked,
	DatabaseVersionInvalid,
	InternalError,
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

		req.onerror = () =>
			// biome-ignore lint/style/noNonNullAssertion: <The error will always be defined in `onerror`>
			errCb?.(req.error!, rej) ?? rej(DrizzlidbError.toErr(req.error));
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

class IdbStorageIndex<T extends GenericObject = GenericObject>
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

	count(range?: StorageKeyRange): Promise<number> {
		return promisifyIdbRequest(
			this.#idx.count(resolveStorageKeyRangeToIdbRange(range)),
		);
	}

	get(key: IdbTypeDirectlyIndexable): Promise<T | undefined> {
		return promisifyIdbRequest(this.#idx.get(coerceToValidKey(key)));
	}

	getAll(options: StorageScanOptions = {}): Promise<T[]> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#idx,
		});
	}

	getAllKeys(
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

class IdbStorageTable<T extends GenericObject = GenericObject>
	implements StorageTable<T>
{
	readonly name: string;

	/** Whether the table is from an explicit transaction callback or implictly created by the adapter */
	readonly #source: "manual" | "auto";
	#objectStore: IDBObjectStore;

	constructor(objectStore: IDBObjectStore, source: "manual" | "auto") {
		this.name = objectStore.name;

		this.#objectStore = objectStore;
		this.#source = source;
	}

	add(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		const addRequest = this.#ensureFreshObjectStore().add(
			value,
			isNotUndefined(key) ? coerceToValidKey(key) : key,
		);

		return promisifyIdbRequest(addRequest, (err, rej) => {
			// https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/add#exceptions
			switch (err?.name) {
				case "ConstraintError":
					rej(
						new DrizzlidbError({
							code: ConstraintViolation,
							details: {
								constraint: "Row exists",
								key,
							},
							message: "Cannot replace pre-existing row. Use `.put()` instead",
						}),
					);
					break;
				case "DataError":
					rej(
						new DrizzlidbError({
							code: ConstraintViolation,
							details: {
								constraint: "Bad key",
								key,
							},
							message: key
								? "Key was required but not supplied"
								: "Invalid key was supplied",
						}),
					);
					break;
			}
		}) as Promise<IdbTypeDirectlyIndexable>;
	}

	clear(): Promise<void> {
		const clearRequest = this.#ensureFreshObjectStore().clear();

		return promisifyIdbRequest(clearRequest);
	}

	count(range?: StorageKeyRange): Promise<number> {
		const countRequest = this.#ensureFreshObjectStore().count(
			resolveStorageKeyRangeToIdbRange(range),
		);

		return promisifyIdbRequest(countRequest);
	}

	async delete(key: IdbTypeDirectlyIndexable): Promise<boolean> {
		const deletionRequest = this.#ensureFreshObjectStore().delete(
			coerceToValidKey(key),
		);

		return promisifyIdbRequest(deletionRequest)
			.then(() => true)
			.catch((e) => {
				throw DrizzlidbError.toErr(e);
			});
	}

	async deleteMany(keys: StorageTableArgForMultiMethodVariant): Promise<void> {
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

			const deletionRequest = this.#ensureFreshObjectStore().delete(query);

			return promisifyIdbRequest(deletionRequest);
		}
	}

	get(key: IdbTypeDirectlyIndexable): Promise<T | undefined> {
		return promisifyIdbRequest(
			this.#ensureFreshObjectStore().get(coerceToValidKey(key)),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#ensureFreshObjectStore(),
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<ReadonlyArray<IdbTypeDirectlyIndexable>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#ensureFreshObjectStore(),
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
			this.#ensureFreshObjectStore().count(coerceToValidKey(key)),
		);

		return !!count;
	}

	index<TIndex extends GenericObject = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		const idx = this.#ensureFreshObjectStore().index(name);

		return new IdbStorageIndex(idx);
	}

	put(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		return promisifyIdbRequest(
			this.#ensureFreshObjectStore().put(
				value,
				isNotUndefined(key) ? coerceToValidKey(key) : key,
			) as IDBRequest<IdbTypeDirectlyIndexable>,
		);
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
		for await (const record of scanUsingCursor<T>(
			this.#ensureFreshObjectStore(),
			options,
		)) {
			yield record;
		}
	}

	/** Checks if the transaction for the object store is expired, and recreates it when possible.
	 */
	#ensureFreshObjectStore(): IDBObjectStore {
		const storeName = this.#objectStore.name;
		const oldTrx = this.#objectStore.transaction;
		const db = oldTrx.db;

		let isTransactionDead = false;

		// If the transaction is dead, any operations on it should throw
		try {
			oldTrx.objectStore(storeName);
		} catch (e) {
			if (
				e instanceof DOMException &&
				(e.name === "TransactionInactiveError" ||
					e.name === "InvalidStateError")
			)
				isTransactionDead = true;
			else throw DrizzlidbError.toErr(e);
		}

		if (!isTransactionDead) return this.#objectStore;

		if (this.#source === "manual")
			throw new DrizzlidbError({
				code: TransactionError,
				details: {
					mode: oldTrx.mode as StorageTransactionMode,
					name: db.name,
					reason: "committed",
					tables: [storeName],
				},
				message:
					"Cannot recreate manually started transactions, to preserve guarantees",
			});

		const newTrx = db.transaction(storeName, oldTrx.mode);

		this.#objectStore = newTrx.objectStore(storeName);

		return this.#objectStore;
	}
}

class IdbStorageTransaction implements StorageTransaction {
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
		if (typeof this.#trx.commit === "function") return this.#trx.commit();

		// Fallback for older browsers since this lib targets 2020 while `trx.commit()` is from 2021
		return new Promise((res, rej) => {
			this.#trx.oncomplete = () => res();
			this.#trx.onerror = () => rej(this.#trx.error);
		});
	}

	table<T extends GenericObject = GenericObject>(
		name: string,
	): IdbStorageTable<T> {
		const objectStore = this.#trx.objectStore(name);

		const table = new IdbStorageTable<T>(objectStore, "manual");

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
					if (!done) poke();
				};
			} catch (e) {
				// Transaction may already be inactive/closed.

				throw DrizzlidbError.toErr(e);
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
class IdbStorageSchema implements StorageSchema {
	readonly #db: IDBDatabase;
	/** The transaction created during db upgrade */
	readonly #trx?: IDBTransaction | null;

	constructor(db: IDBDatabase, trx?: IDBTransaction | null) {
		this.#db = db;
		this.#trx = trx;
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
	}: StorageSchemaCreateTableArg<IdbStorageTransaction>): Promise<
		IdbStorageTable<TValue>
	> {
		const objectStore = this.#db.createObjectStore(name, {
			autoIncrement,
			keyPath: keyPath as string | string[] | undefined,
		});

		const table = new IdbStorageTable<TValue>(objectStore, "auto");

		return table;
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
			return new IdbStorageTable<TValue>(
				this.#getObjectStore(name, trx),
				"auto",
			);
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
		wrappedTrx?: IdbStorageTransaction,
	): IDBObjectStore {
		const resolvedTrx: IDBTransaction =
			wrappedTrx?.trx ?? this.#trx ?? this.#db.transaction(table, "readwrite");

		return resolvedTrx.objectStore(table);
	}

	#getIndexNames(
		table: string,
		wrappedTrx?: IdbStorageTransaction,
	): DOMStringList {
		return this.#getObjectStore(table, wrappedTrx).indexNames;
	}
}

class IdbStorageAdapter implements StorageAdapter {
	readonly name: string;
	readonly schema: IdbStorageSchema;
	readonly version: number;

	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;

	constructor(
		db: IDBDatabase,
		config: IdbStorageConfig,
		trx?: IDBTransaction | null,
	) {
		this.name = db.name;
		this.schema = new IdbStorageSchema(db, trx);
		this.version = db.version;

		this.#config = config;
		this.#db = db;
	}

	async close(): Promise<void> {
		return this.#db.close();
	}

	async trx<TReturnVal>(
		tables: ReadonlyArray<string>,
		mode: StorageTransactionMode,
		/**
		 * NOTE: DO NOT AWAIT UNRELATED PROMISES (i.e any promise that doesn't directly come from the transaction argument), otherwise the transaction may auto-commit (and as of May 2026, this behaviour cannot be reliably controlled) and throw. */
		fn: (tx: StorageTransaction) => Promisable<TReturnVal>,
	): Promise<TReturnVal> {
		return new Promise((res, rej) => {
			const handleError = (e: unknown) => {
				// https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction#exceptions
				if (e instanceof DOMException) {
					switch (e.name) {
						case "NotFoundError":
							return rej(
								new DrizzlidbError({
									code: TransactionError,
									details: {
										mode,
										name: this.name,
										reason: "missing-table",
										tables,
									},
									message: "One or more tables are missing",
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
								}),
							);
						case "QuotaExceededError":
							return rej(
								new DrizzlidbError({
									code: QuotaExceeded,
									message: "Storage quota exceeded",
								}),
							);
						default:
							return rej(DrizzlidbError.toErr(e));
					}
				}
			};

			try {
				const rawTrx = this.#db.transaction(tables, mode, this.#config);

				const trx = new IdbStorageTransaction(rawTrx);

				// Assuming we only `await` the transaction argument, there should be no risk of auto-commits
				Promise.resolve(fn(trx)).then((result) => {
					rawTrx.oncomplete = () => res(result);
				});

				rawTrx.onabort = () => handleError(rawTrx.error);
			} catch (e) {
				handleError(e);
			}
		});
	}
}

export class IdbStorageDriver implements StorageDriver {
	readonly #factory: IDBFactory;
	readonly #config: IdbStorageConfig;

	constructor(
		idbFactory: IDBFactory = indexedDB,
		config?: Partial<IdbStorageConfig>,
	) {
		this.#factory = idbFactory;
		this.#config = { durability: "default", ...config };
	}

	async delete(name: string): Promise<void> {
		return new Promise((res, rej) => {
			const deletionRequest = this.#factory.deleteDatabase(name);

			deletionRequest.onsuccess = () => res();

			deletionRequest.onerror = () =>
				rej(
					new DrizzlidbError({
						code: InternalError,
						message: `Failed to delete database: ${name}`,
					}),
				);
		});
	}

	async list(): Promise<ReadonlyArray<string>> {
		try {
			// See exceptions here: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases#exceptions
			const databases = await this.#factory.databases();

			const dbNames = databases.reduce<string[]>((names, { name }) => {
				if (name) names.push(name);

				return names;
			}, []);

			return dbNames;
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
		{ upgrade, version: versionToOpen = 1 }: StorageDriverOpenOptions = {},
	): Promise<IdbStorageAdapter> {
		if (versionToOpen < 1)
			throw new DrizzlidbError({
				code: DatabaseVersionInvalid,
				details: {
					minExpected: 1,
					used: versionToOpen,
				},
				message: "Cannot open a database with a version lower than 1",
			});

		const storedDbVersion = await this.#getStoredDbVersion(name);

		if (versionToOpen < storedDbVersion)
			throw new DrizzlidbError({
				code: DatabaseVersionInvalid,
				details: { minExpected: storedDbVersion, used: versionToOpen },
				message: "Cannot open a database with a lower version than what exists",
			});

		const shouldUpgrade = versionToOpen > storedDbVersion;

		const openDbRequest = this.#factory.open(name, versionToOpen);

		return new Promise<IdbStorageAdapter>((res, rej) => {
			openDbRequest.onsuccess = () => {
				const { result } = openDbRequest;

				if (!shouldUpgrade) res(new IdbStorageAdapter(result, this.#config));
			};

			openDbRequest.onupgradeneeded = async ({ newVersion, oldVersion }) => {
				const { result, transaction } = openDbRequest;

				if (!shouldUpgrade || !transaction) return;

				try {
					const upgradeAdapter = new IdbStorageAdapter(
						result,
						this.#config,
						transaction,
					);

					const wrappedTx = new IdbStorageTransaction(transaction);

					transaction.oncomplete = () =>
						res(new IdbStorageAdapter(result, this.#config, null));
					transaction.onabort = () => {
						const { error } = transaction;

						switch (error?.name) {
							case "QuotaExceededError":
								return rej(
									new DrizzlidbError({
										code: QuotaExceeded,
										message: "Storage quota exceeded",
									}),
								);

							default:
								return rej(
									new DrizzlidbError({
										code: UpgradeError,
										details: {
											database: name,
											version: { new: newVersion, old: oldVersion },
										},
										message: "Database upgrade aborted",
									}),
								);
						}
					};

					await upgrade?.({
						adapter: upgradeAdapter,
						newVersion: newVersion ?? versionToOpen,
						oldVersion,
						tx: wrappedTx,
					});
				} catch (e) {
					rej(
						new DrizzlidbError({
							code: UpgradeError,
							details: {
								database: name,
								version: { new: newVersion, old: oldVersion },
							},
							message: DrizzlidbError.toStr(e),
						}),
					);
				}
			};

			openDbRequest.onblocked = ({ newVersion, oldVersion }) =>
				rej(
					new DrizzlidbError({
						code: DatabaseBlocked,
						details: {
							database: name,
							version: { new: newVersion, old: oldVersion },
						},
						message: "Database blocked",
					}),
				);

			openDbRequest.onerror = () =>
				rej(DrizzlidbError.toErr(openDbRequest.error));
		});
	}

	async #getStoredDbVersion(dbName: string): Promise<number> {
		if (typeof this.#factory.databases === "function") {
			let storedVersion = 1;

			const dbs = await this.#factory.databases();

			for (const { name, version = 1 } of dbs) {
				if (dbName === name) storedVersion = version;
			}

			return storedVersion;
		} else {
			const db = await promisifyIdbRequest(this.#factory.open(dbName));

			const { version } = db;

			db.close();

			return version;
		}
	}
}
