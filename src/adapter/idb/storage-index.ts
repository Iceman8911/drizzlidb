import type {
	StorageIndex,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTableRow,
} from "../base/base";
import type { AdapterValidKey } from "../shared";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import {
	coerceToValidKey,
	resolveStorageKeyRangeToIdbRange,
} from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";

export class IdbStorageIndex<T extends StorageTableRow = StorageTableRow>
	implements StorageIndex<T>
{
	readonly keyPath: string | readonly string[];
	readonly name: string;
	private readonly idx_: IDBIndex;

	constructor(idx: IDBIndex) {
		this.keyPath = idx.keyPath;
		this.name = idx.name;
		this.idx_ = idx;
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.idx_.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.idx_.get(coerceToValidKey(key))),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<T[]> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.idx_,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<AdapterValidKey[]> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.idx_,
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
		for await (const record of scanUsingCursor<T, TKeysOnly>(this.idx_, {
			...options,
		})) {
			yield record;
		}
	}
}
