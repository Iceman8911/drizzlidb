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
	private readonly store_: MemoryStore;
	private readonly onClose_: () => void;

	private open_ = true;
	/** Serial queue for readwrite transactions to prevent interleaving. */
	private rwQueue_: Promise<void> = Promise.resolve();
	/** Whether we're currently inside a readwrite callback (to reject nested calls). */
	private inRwCallback_ = false;

	constructor(name: string, store: MemoryStore, onClose: () => void) {
		this.name = name;
		this.store_ = store;
		this.onClose_ = onClose;
		this.schema = new MemoryStorageSchema(store);
	}

	get version(): number {
		return this.store_.version_;
	}

	get isOpen(): boolean {
		return this.open_;
	}

	/** Exposed for the driver to mark the schema as being in an upgrade. */
	markSchemaInUpgrade(value: boolean): void {
		this.schema.setInUpgrade(value);
	}

	async close(): Promise<void> {
		if (!this.open_) return;

		// Wait for any in-flight readwrite transaction to finish.
		await this.rwQueue_;
		this.open_ = false;
		this.onClose_();
	}

	async trx<T>(
		tables: readonly [string, ...string[]],
		mode: StorageTransactionMode,
		fn: (tx: StorageTransaction) => Promise<T>,
	): Promise<T> {
		if (!this.open_) {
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
			if (!this.store_.hasTable(table)) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message: `Table "${table}" does not exist`,
				});
			}
		}

		const tx = new MemoryStorageTransaction(this.store_, mode, tables);

		if (mode === "readwrite") {
			// Reject nested readwrite transactions to prevent deadlocks.
			if (this.inRwCallback_) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message:
						"Cannot start a readwrite transaction while another is in progress",
				});
			}

			const prev = this.rwQueue_;

			let release: (() => void) | undefined;
			const next = new Promise<void>((resolve) => {
				release = resolve;
			});
			this.rwQueue_ = next;

			await prev;

			this.inRwCallback_ = true;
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
				// Errors we threw ourselves already carry the right code
				if (e instanceof DrizzlidbError) throw e;
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					message: e instanceof Error ? e.message : "Transaction failed",
				});
			} finally {
				this.inRwCallback_ = false;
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
			// Errors we threw ourselves already carry the right code
			if (e instanceof DrizzlidbError) throw e;
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: e instanceof Error ? e.message : "unknown",
			});
		}
	}
}
