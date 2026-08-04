import type {
	StorageIndex,
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTableRow,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import type { AdapterValidKey } from "../shared/types/adapter";
import type { MemoryStore } from "./memory-store";

export class MemoryStorageIndex<T extends StorageTableRow = StorageTableRow>
	implements StorageIndex<T>
{
	readonly keyPath: string | readonly string[];
	readonly name: string;
	private readonly store_: MemoryStore;
	private readonly tableName_: string;
	private readonly indexName_: string;

	constructor(store: MemoryStore, tableName: string, indexName: string) {
		this.store_ = store;
		this.tableName_ = tableName;
		this.indexName_ = indexName;

		const def = store.getIndexDef(tableName, indexName);
		const keyPath = def?.keyPath_ ?? [];

		this.keyPath = keyPath.length === 1 ? keyPath[0] : keyPath;
		this.name = indexName;
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() => {
			const entries = this.store_.getMatchingIndexEntries(
				this.tableName_,
				this.indexName_,
				range,
			);

			return entries.length;
		});
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() => {
			const entries = this.store_.getMatchingIndexEntries(
				this.tableName_,
				this.indexName_,
				{ only: key },
			);

			const first = entries[0];
			if (!first) return undefined;

			return first.row as T;
		});
	}

	async getAll(options: StorageScanOptions = {}): Promise<T[]> {
		return catchAndRethrowSynchronousErrors(() => {
			const entries = this.store_.getMatchingIndexEntries(
				this.tableName_,
				this.indexName_,
				options.range,
				options.direction,
				options.unique,
			);

			let result = entries.map((e) => e.row as T);

			if (options.offset) {
				result = result.slice(options.offset);
			}

			if (options.limit !== undefined) {
				result = result.slice(0, options.limit);
			}

			return result;
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<AdapterValidKey[]> {
		return catchAndRethrowSynchronousErrors(() => {
			const entries = this.store_.getMatchingIndexEntries(
				this.tableName_,
				this.indexName_,
				options.range,
				options.direction,
				options.unique,
			);

			let result = entries.map((e) => e.primaryKey);

			if (options.offset) {
				result = result.slice(options.offset);
			}

			if (options.limit !== undefined) {
				result = result.slice(0, options.limit);
			}

			return result;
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
		const entries = this.store_.getMatchingIndexEntries(
			this.tableName_,
			this.indexName_,
			options.range,
			options.direction,
			options.unique,
		);

		let start = options.offset ?? 0;
		let yielded = 0;

		for (const entry of entries) {
			if (start > 0) {
				start--;
				continue;
			}

			if (options.limit !== undefined && yielded >= options.limit) break;

			if (options.keysOnly) {
				yield {
					key: entry.indexKey,
					primaryKey: entry.primaryKey,
				} as StorageRecord<T, TKeysOnly>;
			} else {
				yield {
					key: entry.indexKey,
					primaryKey: entry.primaryKey,
					value: entry.row as T,
				} as StorageRecord<T, TKeysOnly>;
			}

			yielded++;
		}
	}
}
