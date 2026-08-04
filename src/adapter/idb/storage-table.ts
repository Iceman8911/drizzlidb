/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type {
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTable,
	StorageTableRow,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import type { AdapterValidKey } from "../shared/types/adapter";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import {
	coerceToValidKey,
	resolveStorageKeyRangeToIdbRange,
} from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";
import { IdbStorageIndex } from "./storage-index";

export class IdbStorageTable<T extends StorageTableRow = StorageTableRow>
	implements StorageTable<T>
{
	readonly name: string;
	private objectStore_: IDBObjectStore;

	constructor(objectStore: IDBObjectStore) {
		this.name = objectStore.name;
		this.objectStore_ = objectStore;
	}

	async add(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const addRequest = this.objectStore_.add(
				row,
				key as IDBValidKey | undefined,
			) as IDBRequest<AdapterValidKey>;

			return promisifyIdbRequest(addRequest);
		});
	}

	async addMany(
		...entries: readonly { key?: AdapterValidKey; row: T }[]
	): Promise<ReadonlyArray<AdapterValidKey>> {
		return Promise.all(entries.map(({ row, key }) => this.add(row, key)));
	}

	async clear(): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			await promisifyIdbRequest(this.objectStore_.clear());
		});
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.objectStore_.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async delete(key: AdapterValidKey): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			await promisifyIdbRequest(
				this.objectStore_.delete(coerceToValidKey(key)),
			);
		});
	}

	async deleteMany(...keys: ReadonlyArray<AdapterValidKey>): Promise<void> {
		await Promise.all(keys.map((key) => this.delete(key)));
	}

	async deleteRange(range?: StorageKeyRange): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const query = resolveStorageKeyRangeToIdbRange(range);

			if (!query) {
				await promisifyIdbRequest(this.objectStore_.clear());
				return;
			}

			await promisifyIdbRequest(this.objectStore_.delete(query));
		});
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.objectStore_.get(coerceToValidKey(key))),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.objectStore_,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<ReadonlyArray<AdapterValidKey>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.objectStore_,
		});
	}

	async getMany(
		...keys: ReadonlyArray<AdapterValidKey>
	): Promise<ReadonlyArray<T | undefined>> {
		return Promise.all(keys.map((key) => this.get(key)));
	}

	async has(key: AdapterValidKey): Promise<boolean> {
		return !!(await this.count({ only: key }));
	}

	index<TIndex extends StorageTableRow = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		return new IdbStorageIndex(this.objectStore_.index(name));
	}

	async put(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const putReq = this.objectStore_.put(
				row,
				key as IDBValidKey | undefined,
			) as IDBRequest<AdapterValidKey>;

			return promisifyIdbRequest(putReq);
		});
	}

	async putMany(
		entries: ReadonlyArray<{ key?: AdapterValidKey; row: T }>,
	): Promise<ReadonlyArray<AdapterValidKey>> {
		return Promise.all(entries.map(({ row, key }) => this.put(row, key)));
	}

	async *scan<TKeysOnly extends boolean = false>(
		options: StorageScanOptions<TKeysOnly> = {},
	): AsyncGenerator<StorageRecord<T, TKeysOnly>> {
		for await (const record of scanUsingCursor<T, TKeysOnly>(
			this.objectStore_,
			{ ...options },
		)) {
			yield record;
		}
	}
}
