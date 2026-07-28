import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageAdapter,
	StorageTransaction,
	StorageTransactionMode,
} from "../base/base";
import type { MemoryStore } from "./memory-store";
import { MemoryStorageSchema } from "./storage-schema";
import { MemoryStorageTransaction } from "./storage-transaction";

export class MemoryStorageAdapter implements StorageAdapter {
	readonly name: string;
	readonly schema: MemoryStorageSchema;
	readonly #store: MemoryStore;
	readonly #onClose: () => void;

	#open = true;
	/** Serial queue for readwrite transactions to prevent interleaving. */
	#rwQueue: Promise<void> = Promise.resolve();
	/** Whether we're currently inside a readwrite callback (to reject nested calls). */
	#inRwCallback = false;

	constructor(name: string, store: MemoryStore, onClose: () => void) {
		this.name = name;
		this.#store = store;
		this.#onClose = onClose;
		this.schema = new MemoryStorageSchema(store);
	}

	get version(): number {
		return this.#store.version;
	}

	/** Exposed for the driver to mark the schema as being in an upgrade. */
	markSchemaInUpgrade(value: boolean): void {
		this.schema.setInUpgrade(value);
	}

	async close(): Promise<void> {
		if (!this.#open) return;

		// Wait for any in-flight readwrite transaction to finish.
		await this.#rwQueue;
		this.#open = false;
		this.#onClose();
	}

	async trx<T>(
		tables: readonly [string, ...string[]],
		mode: StorageTransactionMode,
		fn: (tx: StorageTransaction) => Promise<T>,
	): Promise<T> {
		if (!this.#open) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot start a transaction on a closed adapter",
			});
		}

		if (tables.length === 0) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Transaction scope must include at least one table",
			});
		}

		// Validate that all requested tables exist.
		for (const table of tables) {
			if (!this.#store.hasTable(table)) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message: `Table "${table}" does not exist`,
				});
			}
		}

		const tx = new MemoryStorageTransaction(this.#store, mode, tables);

		if (mode === "readwrite") {
			// Reject nested readwrite transactions to prevent deadlocks.
			if (this.#inRwCallback) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message:
						"Cannot start a readwrite transaction while another is in progress",
				});
			}

			const prev = this.#rwQueue;

			let release: (() => void) | undefined;
			const next = new Promise<void>((resolve) => {
				release = resolve;
			});
			this.#rwQueue = next;

			await prev;

			this.#inRwCallback = true;
			try {
				const result = await fn(tx);
				// Only auto-commit if the user hasn't already committed or aborted.
				if (!tx.hasEnded) {
					await tx.commit();
				}
				return result;
			} catch (e) {
				if (!tx.hasEnded) {
					try {
						await tx.abort(e);
					} catch {
						/* abort throws, swallow it */
					}
				}
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message: e instanceof Error ? e.message : "Transaction failed",
				});
			} finally {
				this.#inRwCallback = false;
				release?.();
			}
		}

		// Readonly transactions can run concurrently.
		try {
			const result = await fn(tx);
			if (!tx.hasEnded) {
				await tx.commit();
			}
			return result;
		} catch (e) {
			if (!tx.hasEnded) {
				try {
					await tx.abort(e);
				} catch {
					/* abort throws, swallow it */
				}
			}
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: e instanceof Error ? e.message : "unknown",
			});
		}
	}
}
