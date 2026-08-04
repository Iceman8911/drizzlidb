import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTable,
	StorageTableRow,
	StorageTransactionMode,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import type { AdapterValidKey } from "../shared/types/adapter";
import type { MemoryStore } from "./memory-store";
import { MemoryStorageIndex } from "./storage-index";
import type { MemoryStorageTransaction } from "./storage-transaction";

const requireReadwrite = (mode: StorageTransactionMode): void => {
	if (mode !== "readwrite") {
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.AdapterError,
			message: "Cannot perform write operation in a readonly transaction",
		});
	}
};

const requireActive = (tx?: MemoryStorageTransaction): void => {
	if (tx?.hasEnded) {
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.TransactionError,
			details: { reason: "inactive" },
			message: "Transaction has already ended",
		});
	}
};

export class MemoryStorageTable<T extends StorageTableRow = StorageTableRow>
	implements StorageTable<T>
{
	readonly name: string;
	private readonly store_: MemoryStore;
	private readonly tableName_: string;
	private readonly mode_: StorageTransactionMode;
	readonly tx_?: MemoryStorageTransaction;

	constructor(
		store: MemoryStore,
		tableName: string,
		mode: StorageTransactionMode,
		tx?: MemoryStorageTransaction,
	) {
		this.name = tableName;
		this.store_ = store;
		this.tableName_ = tableName;
		this.mode_ = mode;
		this.tx_ = tx;
	}

	async add(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.addRow(this.tableName_, row, key),
		);
	}

	async addMany(
		...entries: readonly { key?: AdapterValidKey; row: T }[]
	): Promise<ReadonlyArray<AdapterValidKey>> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return Promise.all(entries.map(({ row, key }) => this.add(row, key)));
	}

	async clear(): Promise<void> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.clearTable(this.tableName_),
		);
	}

	async count(range?: StorageKeyRange): Promise<number> {
		requireActive(this.tx_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.countRows(this.tableName_, range),
		);
	}

	async delete(key: AdapterValidKey): Promise<void> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.deleteRow(this.tableName_, key),
		);
	}

	async deleteMany(...keys: ReadonlyArray<AdapterValidKey>): Promise<void> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		await Promise.all(keys.map((key) => this.delete(key)));
	}

	async deleteRange(range?: StorageKeyRange): Promise<void> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.deleteRange(this.tableName_, range),
		);
	}

	async get(key: AdapterValidKey): Promise<T | undefined> {
		requireActive(this.tx_);
		return catchAndRethrowSynchronousErrors(
			() => this.store_.getRow(this.tableName_, key) as T | undefined,
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		requireActive(this.tx_);
		return catchAndRethrowSynchronousErrors(() => {
			const keyIds = this.store_.getMatchingKeyIds(
				this.tableName_,
				options.range,
				options.direction,
			);

			let result: T[] = keyIds
				.map((kId) => {
					const entry = this.store_.getRowEntry(this.tableName_, kId);
					return entry?.row_ as T | undefined;
				})
				.filter((r): r is T => r !== undefined);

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
	): Promise<ReadonlyArray<AdapterValidKey>> {
		requireActive(this.tx_);
		return catchAndRethrowSynchronousErrors(() => {
			const keyIds = this.store_.getMatchingKeyIds(
				this.tableName_,
				options.range,
				options.direction,
			);

			let keys: AdapterValidKey[] = keyIds
				.map((kId) => {
					const entry = this.store_.getRowEntry(this.tableName_, kId);
					return entry?.key_;
				})
				.filter((k): k is AdapterValidKey => k !== undefined);

			if (options.offset) {
				keys = keys.slice(options.offset);
			}

			if (options.limit !== undefined) {
				keys = keys.slice(0, options.limit);
			}

			return keys;
		});
	}

	async getMany(
		...keys: ReadonlyArray<AdapterValidKey>
	): Promise<ReadonlyArray<T | undefined>> {
		requireActive(this.tx_);
		return Promise.all(keys.map((key) => this.get(key)));
	}

	async has(key: AdapterValidKey): Promise<boolean> {
		requireActive(this.tx_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.hasRow(this.tableName_, key),
		);
	}

	index<TIndex extends StorageTableRow = T>(
		name: string,
	): MemoryStorageIndex<TIndex> {
		if (!this.store_.hasIndex(this.tableName_, name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Index "${name}" does not exist on table "${this.tableName_}"`,
			});
		}
		return new MemoryStorageIndex<TIndex>(this.store_, this.tableName_, name);
	}

	async put(row: T, key?: AdapterValidKey): Promise<AdapterValidKey> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return catchAndRethrowSynchronousErrors(() =>
			this.store_.putRow(this.tableName_, row, key),
		);
	}

	async putMany(
		entries: ReadonlyArray<{ key?: AdapterValidKey; row: T }>,
	): Promise<ReadonlyArray<AdapterValidKey>> {
		requireActive(this.tx_);
		requireReadwrite(this.mode_);
		return Promise.all(entries.map(({ row, key }) => this.put(row, key)));
	}

	async *scan<TKeysOnly extends boolean = false>(
		options: StorageScanOptions<TKeysOnly> = {},
	): AsyncGenerator<StorageRecord<T, TKeysOnly>> {
		requireActive(this.tx_);
		const keyIds = this.store_.getMatchingKeyIds(
			this.tableName_,
			options.range,
			options.direction,
		);

		let start = options.offset ?? 0;
		let yielded = 0;

		for (const kId of keyIds) {
			if (start > 0) {
				start--;
				continue;
			}

			if (options.limit !== undefined && yielded >= options.limit) break;

			const entry = this.store_.getRowEntry(this.tableName_, kId);
			if (!entry) continue;

			if (options.keysOnly) {
				yield {
					key: entry.key_,
					primaryKey: entry.key_,
				} as StorageRecord<T, TKeysOnly>;
			} else {
				yield {
					key: entry.key_,
					primaryKey: entry.key_,
					value: entry.row_ as T,
				} as StorageRecord<T, TKeysOnly>;
			}

			yielded++;
		}
	}
}
