import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageTableRow,
	StorageTransaction,
	StorageTransactionMode,
} from "../base/base";
import type { MemoryStore } from "./memory-store";
import { MemoryStorageTable } from "./storage-table";

export class MemoryStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;
	private readonly store_: MemoryStore;
	private readonly snapshot_: MemoryStore | null;
	private readonly scopedTables_: readonly string[];

	private committed_ = false;
	private aborted_ = false;

	/** Whether the transaction has been committed or aborted. */
	get hasEnded(): boolean {
		return this.committed_ || this.aborted_;
	}

	constructor(
		store: MemoryStore,
		mode: StorageTransactionMode,
		scopedTables: readonly string[],
	) {
		this.mode = mode;
		this.store_ = store;
		this.scopedTables_ = scopedTables;

		// For readwrite transactions, take a snapshot for rollback.
		this.snapshot_ = mode === "readwrite" ? store.clone() : null;
	}

	async abort(_reason?: unknown): Promise<void> {
		if (this.aborted_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a transaction more than once",
			});
		}

		if (this.committed_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a committed transaction",
			});
		}

		if (this.snapshot_) {
			this.store_.restoreFrom(this.snapshot_);
		}

		this.aborted_ = true;

		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.TransactionError,
			message: "Transaction aborted",
		});
	}

	async commit(): Promise<void> {
		if (this.committed_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit a transaction more than once",
			});
		}

		if (this.aborted_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit an aborted transaction",
			});
		}

		this.committed_ = true;
	}

	table<T extends StorageTableRow = StorageTableRow>(
		name: string,
	): MemoryStorageTable<T> {
		if (this.aborted_ || this.committed_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: this.aborted_ ? "aborted" : "inactive" },
				message: "Transaction has already ended",
			});
		}

		// Empty scope means upgrade — allow any table.
		if (this.scopedTables_.length > 0 && !this.scopedTables_.includes(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: `Table "${name}" not in scope for this transaction`,
			});
		}

		return new MemoryStorageTable<T>(this.store_, name, this.mode, this);
	}

	async waitFor<TReturnVal>(promise: Promise<TReturnVal>): Promise<TReturnVal> {
		if (this.committed_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "inactive" },
				message:
					"Cannot wait for a promise when the transaction has been committed",
			});
		}

		if (this.aborted_) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "aborted" },
				message:
					"Cannot wait for a promise when the transaction has been aborted",
			});
		}

		return promise;
	}
}
