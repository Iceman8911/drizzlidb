/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type { GenericObject } from "../../core/src/shared/types/util";
import { isNotUndefined } from "../../core/src/shared/util";
import type {
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTable,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import type { AdapterValidKey } from "../shared/types/adapter";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import { resolveStorageKeyRangeToIdbRange } from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";
import { IdbStorageIndex } from "./storage-index";

export class IdbStorageTable<T extends GenericObject = GenericObject>
	implements StorageTable<T>
{
	readonly name: string;

	#objectStore: IDBObjectStore;

	constructor(objectStore: IDBObjectStore) {
		this.name = objectStore.name;
		this.#objectStore = objectStore;
	}

	async add(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const addRequest = this.#objectStore.add(
				row,
				isNotUndefined(key) ? (key as IDBValidKey) : key,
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
			await promisifyIdbRequest(this.#objectStore.clear());
		});
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.#objectStore.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async delete(key: AdapterValidKey): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			await promisifyIdbRequest(this.#objectStore.delete(key as IDBValidKey));
		});
	}

	async deleteMany(...keys: ReadonlyArray<AdapterValidKey>): Promise<void> {
		await Promise.all(keys.map((key) => this.delete(key)));
	}

	async deleteRange(range?: StorageKeyRange): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const query = resolveStorageKeyRangeToIdbRange(range);

			if (!query) {
				await promisifyIdbRequest(this.#objectStore.clear());
				return;
			}

			await promisifyIdbRequest(this.#objectStore.delete(query));
		});
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.#objectStore.get(key as IDBValidKey)),
		);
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
	): Promise<ReadonlyArray<AdapterValidKey>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async getMany(
		...keys: ReadonlyArray<AdapterValidKey>
	): Promise<ReadonlyArray<T | undefined>> {
		return Promise.all(keys.map((key) => this.get(key)));
	}

	async has(key: AdapterValidKey): Promise<boolean> {
		return catchAndRethrowSynchronousErrors(async () => {
			const count = await promisifyIdbRequest(
				this.#objectStore.count(key as IDBValidKey),
			);

			return !!count;
		});
	}

	index<TIndex extends GenericObject = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		return new IdbStorageIndex(this.#objectStore.index(name));
	}

	async put(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const putReq = this.#objectStore.put(
				row,
				isNotUndefined(key) ? (key as IDBValidKey) : key,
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
			this.#objectStore,
			options,
		)) {
			yield record;
		}
	}
}
