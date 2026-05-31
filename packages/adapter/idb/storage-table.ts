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
import type { AdapterValueDirectlyIndexable } from "../shared/types/adapter";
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

	async add(
		value: T,
		key?: AdapterValueDirectlyIndexable,
	): Promise<AdapterValueDirectlyIndexable> {
		return catchAndRethrowSynchronousErrors(async () => {
			const addRequest = this.#objectStore.add(
				value,
				isNotUndefined(key) ? (key as IDBValidKey) : key,
			) as IDBRequest<AdapterValueDirectlyIndexable>;

			return promisifyIdbRequest(addRequest);
		});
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

	async delete(key: AdapterValueDirectlyIndexable): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			await promisifyIdbRequest(this.#objectStore.delete(key as IDBValidKey));
		});
	}

	async get(key: AdapterValueDirectlyIndexable): Promise<T | undefined> {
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
	): Promise<ReadonlyArray<AdapterValueDirectlyIndexable>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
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

	async has(key: AdapterValueDirectlyIndexable): Promise<boolean> {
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

	async put(
		value: T,
		key?: AdapterValueDirectlyIndexable,
	): Promise<AdapterValueDirectlyIndexable> {
		return catchAndRethrowSynchronousErrors(async () => {
			const putReq = this.#objectStore.put(
				value,
				isNotUndefined(key) ? (key as IDBValidKey) : key,
			) as IDBRequest<AdapterValueDirectlyIndexable>;

			return promisifyIdbRequest(putReq);
		});
	}

	async *scan(
		options: StorageScanOptions = {},
	): AsyncGenerator<StorageRecord<T>> {
		for await (const record of scanUsingCursor<T>(this.#objectStore, options)) {
			yield record;
		}
	}
}
