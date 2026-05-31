/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type { GenericObject } from "../../core/src/shared/types/util";
import type {
	StorageIndex,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
} from "../base/base";
import type { AdapterValueDirectlyIndexable } from "../shared";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import { resolveStorageKeyRangeToIdbRange } from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";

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
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.#idx.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async get(key: AdapterValueDirectlyIndexable): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.#idx.get(key as IDBValidKey)),
		);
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
	): Promise<AdapterValueDirectlyIndexable[]> {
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
