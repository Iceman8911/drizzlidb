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
import { getIndexableFromAdapterKey } from "./normalization";
import {
	attachMetadataToRow,
	detachMetadataFromRow,
} from "./normalization/metadata";
import type { IdbStorageConfig } from "./shared/config";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import { resolveStorageKeyRangeToIdbRange } from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";
import { IdbStorageIndex } from "./storage-index";
import type { IdbStorageSchema } from "./storage-schema";

export class IdbStorageTable<T extends GenericObject = GenericObject>
	implements StorageTable<T>
{
	readonly name: string;

	readonly #config: IdbStorageConfig;
	readonly #schema: IdbStorageSchema;

	#objectStore: IDBObjectStore;

	constructor(
		objectStore: IDBObjectStore,
		schema: IdbStorageSchema,
		config: IdbStorageConfig,
	) {
		this.name = objectStore.name;
		this.#config = config;
		this.#objectStore = objectStore;
		this.#schema = schema;
	}

	async add(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const addRequest = this.#objectStore.add(
				attachMetadataToRow(
					row,
					this.#schema.redirectableColumnPaths.get(this.name) ?? [],
				),
				isNotUndefined(key) ? getIndexableFromAdapterKey(key) : key,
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
			await promisifyIdbRequest(
				this.#objectStore.delete(getIndexableFromAdapterKey(key)),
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
				await promisifyIdbRequest(this.#objectStore.clear());
				return;
			}

			await promisifyIdbRequest(this.#objectStore.delete(query));
		});
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.#objectStore.get(getIndexableFromAdapterKey(key)),
			).then((data) =>
				this.#config.stripMeta ? detachMetadataFromRow(data) : data,
			),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		return getAllKeysOrValues({
			mode: "value",
			options: { ...options, ...this.#config },
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<ReadonlyArray<AdapterValidKey>> {
		return getAllKeysOrValues({
			mode: "key",
			options: { ...options, ...this.#config },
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
		return !!(await this.count({ only: key }));
	}

	index<TIndex extends GenericObject = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		return new IdbStorageIndex(this.#objectStore.index(name), this.#config);
	}

	async put(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		return catchAndRethrowSynchronousErrors(async () => {
			const putReq = this.#objectStore.put(
				attachMetadataToRow(
					row,
					this.#schema.redirectableColumnPaths.get(this.name) ?? [],
				),
				isNotUndefined(key) ? getIndexableFromAdapterKey(key) : key,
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
			{ ...options, ...this.#config },
		)) {
			yield record;
		}
	}
}
