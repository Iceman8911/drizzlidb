/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type { GenericObject } from "../../core/src/shared/types/util";
import type {
	StorageIndex,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
} from "../base/base";
import type { AdapterValidKey } from "../shared";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import { getIndexableFromAdapterKey } from "./normalization";
import { detachMetadataFromRow } from "./normalization/metadata";
import type { IdbStorageConfig } from "./shared/config";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import { resolveStorageKeyRangeToIdbRange } from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";

export class IdbStorageIndex<T extends GenericObject = GenericObject>
	implements StorageIndex<T>
{
	readonly keyPath: string | readonly string[];
	readonly name: string;

	readonly #config: IdbStorageConfig;
	readonly #idx: IDBIndex;

	constructor(idx: IDBIndex, config: IdbStorageConfig) {
		this.keyPath = idx.keyPath;
		this.name = idx.name;

		this.#config = config;
		this.#idx = idx;
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.#idx.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.#idx.get(getIndexableFromAdapterKey(key))).then(
				(data) => (this.#config.stripMeta ? detachMetadataFromRow(data) : data),
			),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<T[]> {
		return getAllKeysOrValues({
			mode: "value",
			options: { ...options, ...this.#config },
			scanner: (opts) => this.scan(opts),
			storeLike: this.#idx,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<AdapterValidKey[]> {
		return getAllKeysOrValues({
			mode: "key",
			options: { ...options, ...this.#config },
			scanner: (opts) => this.scan(opts),
			storeLike: this.#idx,
		});
	}

	async getMany(
		...keys: ReadonlyArray<AdapterValidKey>
	): Promise<ReadonlyArray<T | undefined>> {
		return Promise.all(keys.map((key) => this.get(key)));
	}

	async *scan<TKeysOnly extends boolean = false>(
		options: StorageScanOptions<TKeysOnly> = {},
	): AsyncGenerator<StorageRecord<T, TKeysOnly>> {
		for await (const record of scanUsingCursor<T, TKeysOnly>(this.#idx, {
			...options,
			...this.#config,
		})) {
			yield record;
		}
	}
}
