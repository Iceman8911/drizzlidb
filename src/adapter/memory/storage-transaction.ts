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
	readonly #store: MemoryStore;
	readonly #snapshot: MemoryStore | null;
	readonly #scopedTables: readonly string[];

	#committed = false;
	#aborted = false;

	/** Whether the transaction has been committed or aborted. */
	get hasEnded(): boolean {
		return this.#committed || this.#aborted;
	}

	constructor(
		store: MemoryStore,
		mode: StorageTransactionMode,
		scopedTables: readonly string[],
	) {
		this.mode = mode;
		this.#store = store;
		this.#scopedTables = scopedTables;

		// For readwrite transactions, take a snapshot for rollback.
		this.#snapshot = mode === "readwrite" ? store.clone() : null;
	}

	async abort(_reason?: unknown): Promise<void> {
		if (this.#aborted) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a transaction more than once",
			});
		}

		if (this.#committed) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a committed transaction",
			});
		}

		if (this.#snapshot) {
			this.#store.restoreFrom(this.#snapshot);
		}

		this.#aborted = true;

		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.TransactionError,
			message: "Transaction aborted",
		});
	}

	async commit(): Promise<void> {
		if (this.#committed) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit a transaction more than once",
			});
		}

		if (this.#aborted) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit an aborted transaction",
			});
		}

		this.#committed = true;
	}

	table<T extends StorageTableRow = StorageTableRow>(
		name: string,
	): MemoryStorageTable<T> {
		if (this.#aborted || this.#committed) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: this.#aborted ? "aborted" : "inactive" },
				message: "Transaction has already ended",
			});
		}

		// Empty scope means upgrade — allow any table.
		if (this.#scopedTables.length > 0 && !this.#scopedTables.includes(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: `Table "${name}" not in scope for this transaction`,
			});
		}

		return new MemoryStorageTable<T>(this.#store, name, this.mode, this);
	}

	async waitFor<TReturnVal>(promise: Promise<TReturnVal>): Promise<TReturnVal> {
		if (this.#committed) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "inactive" },
				message:
					"Cannot wait for a promise when the transaction has been committed",
			});
		}

		if (this.#aborted) {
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
