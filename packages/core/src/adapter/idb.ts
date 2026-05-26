/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */
import type { Promisable } from "type-fest";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { IdbTypeDirectlyIndexable } from "../shared/types/idb";
import type { GenericObject } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	StorageAdapter,
	StorageCapabilities,
	StorageDriver,
	StorageDriverOpenOptions,
	StorageIndex,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageSchema,
	StorageSchemaIndexOptions,
	StorageSchemaPrimaryKeyOptions,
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

	readonly #objectStore: IDBObjectStore;

	constructor(objectStore: IDBObjectStore) {
		this.name = objectStore.name;

		this.#objectStore = objectStore;
	}

	add(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		const addRequest = this.#objectStore.add(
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
		const clearRequest = this.#objectStore.clear();

		return promisifyIdbRequest(clearRequest);
	}

	count(range?: StorageKeyRange): Promise<number> {
		const countRequest = this.#objectStore.count(
			resolveStorageKeyRangeToIdbRange(range),
		);

		return promisifyIdbRequest(countRequest);
	}

	async delete(key: IdbTypeDirectlyIndexable): Promise<boolean> {
		const deletionRequest = this.#objectStore.delete(coerceToValidKey(key));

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

			const deletionRequest = this.#objectStore.delete(query);

			return promisifyIdbRequest(deletionRequest);
		}
	}

	get(key: IdbTypeDirectlyIndexable): Promise<T | undefined> {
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

	put(
		value: T,
		key?: IdbTypeDirectlyIndexable,
	): Promise<IdbTypeDirectlyIndexable> {
		return promisifyIdbRequest(
			this.#objectStore.put(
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
		for await (const record of scanUsingCursor<T>(this.#objectStore, options)) {
			yield record;
		}
	}
}

class IdbStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;

	readonly #trx: IDBTransaction;

	constructor(transaction: IDBTransaction) {
		this.#trx = transaction;
		this.mode = transaction.mode as StorageTransactionMode;
	}

	async abort(): Promise<void> {
		this.#trx.abort();
	}

	table<T extends GenericObject = GenericObject>(
		name: string,
	): IdbStorageTable<T> {
		const objectStore = this.#trx.objectStore(name);

		const table = new IdbStorageTable<T>(objectStore);

		return table;
	}
}

/** This should only be used in context of db upgrades */
class IdbStorageSchema implements StorageSchema {
	readonly #db: IDBDatabase;
	/** The transaction created during db upgrade */
	readonly #trx: IDBTransaction;

	constructor(db: IDBDatabase, trx: IDBTransaction) {
		this.#db = db;
		this.#trx = trx;
	}

	async createIndex(
		table: string,
		name: string,
		keyPath: string | ReadonlyArray<string>,
		options?: StorageSchemaIndexOptions,
	): Promise<void> {
		this.#getObjectStore(table).createIndex(name, keyPath, options);
	}

	async createTable<TValue extends GenericObject>(
		name: string,
		{ autoIncrement, keyPath }: StorageSchemaPrimaryKeyOptions = {},
	): Promise<IdbStorageTable<TValue>> {
		const objectStore = this.#db.createObjectStore(name, {
			autoIncrement,
			keyPath: keyPath as string | string[] | undefined,
		});

		const table = new IdbStorageTable<TValue>(objectStore);

		return table;
	}

	async deleteIndex(table: string, name: string): Promise<void> {
		this.#getObjectStore(table).deleteIndex(name);
	}

	async deleteTable(name: string): Promise<void> {
		this.#db.deleteObjectStore(name);
	}

	async getTable<TValue extends GenericObject>(
		name: string,
	): Promise<IdbStorageTable<TValue> | null> {
		try {
			return new IdbStorageTable<TValue>(this.#getObjectStore(name));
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

	async hasIndex(table: string, index: string): Promise<boolean> {
		return this.#getIndexNames(table).contains(index);
	}

	async listIndexes(table: string): Promise<ReadonlyArray<string>> {
		return [...this.#getIndexNames(table)];
	}

	async listTables(): Promise<ReadonlyArray<string>> {
		return [...this.#db.objectStoreNames];
	}

	#getObjectStore(table: string): IDBObjectStore {
		return this.#trx.objectStore(table);
	}

	#getIndexNames(table: string): DOMStringList {
		return this.#getObjectStore(table).indexNames;
	}
}

class IdbStorageAdapter implements StorageAdapter {
	readonly capabilities: StorageCapabilities = {
		autoIncrement: true,
		compoundIndexes: true,
		compoundKeys: true,
		indexes: true,
		multiTableTrxs: true,
		rangeScans: true,
		reverseScans: true,
		schema: true,
		streaming: true,
		trxs: true,
		uniqueIndexes: true,
		versioning: true,
	};

	readonly name: string;
	readonly schema: IdbStorageSchema;
	readonly version: number;

	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;

	constructor(db: IDBDatabase, trx: IDBTransaction, config: IdbStorageConfig) {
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
			(async () => {
				try {
					const rawTrx = this.#db.transaction(tables, mode, this.#config);

					const trx = new IdbStorageTransaction(rawTrx);

					// Assuming we only `await` the transaction argument, there should be no risk of auto-commits
					const result = await fn(trx);

					res(result);
				} catch (e) {
					// https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction#exceptions
					if (e instanceof DOMException) {
						switch (e.name) {
							case "NotFoundError":
								rej(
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
								break;
							case "InvalidStateError":
								rej(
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
								break;
						}

						rej(DrizzlidbError.toErr(e));
					}
				}
			})();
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
				const { result, transaction } = openDbRequest;

				if (!shouldUpgrade && transaction)
					res(new IdbStorageAdapter(result, transaction, this.#config));
			};

			openDbRequest.onupgradeneeded = async ({ newVersion, oldVersion }) => {
				const { result, transaction } = openDbRequest;

				if (!shouldUpgrade || !transaction) return;

				try {
					const adapter = new IdbStorageAdapter(
						result,
						transaction,
						this.#config,
					);

					await upgrade?.(adapter, oldVersion, newVersion ?? versionToOpen);

					res(adapter);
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
