/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageTableRow,
	StorageTransaction,
	StorageTransactionMode,
} from "../base";
import type { IdbStorageAdapter } from "./storage-adapter";
import { IdbStorageTable } from "./storage-table";

export class IdbStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;
	private readonly adapter_: IdbStorageAdapter;
	private readonly trx_: IDBTransaction;

	private isAborted_ = false;
	private isCommitted_ = false;

	constructor(transaction: IDBTransaction, adapter: IdbStorageAdapter) {
		this.trx_ = transaction;
		this.adapter_ = adapter;
		this.mode = transaction.mode as StorageTransactionMode;
	}

	get trx() {
		return this.trx_;
	}

	async abort(_reason?: unknown): Promise<void> {
		if (this.isAborted_)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a transction more than once",
			});

		this.trx_.abort();
		this.isAborted_ = true;
	}

	async commit(): Promise<void> {
		if (this.isCommitted_)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit a transction more than once",
			});

		if (typeof this.trx_.commit === "function") {
			this.trx_.commit();
			this.isCommitted_ = true;
			return;
		}

		// Best effort attempt to force a commit
		return new Promise((res, rej) => {
			const commitAndResolve = () => {
				this.isCommitted_ = true;
				res();
			};

			this.trx_.oncomplete = () => commitAndResolve();
			this.trx_.onerror = () => rej(this.trx_.error);
			this.trx_.onabort = () => rej();

			// Resolve a new task after a few milliseconds at worst
			setTimeout(commitAndResolve, 10);
		});
	}

	table<T extends StorageTableRow = StorageTableRow>(
		name: string,
	): IdbStorageTable<T> {
		return new IdbStorageTable<T>(this.trx_.objectStore(name));
	}

	async waitFor<TReturnVal>(work: Promise<TReturnVal>): Promise<TReturnVal> {
		if (this.isCommitted_)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "inactive" },
				message:
					"Cannot wait for a promise when the transaction has been committed",
			});

		if (this.isAborted_)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "aborted" },
				message:
					"Cannot wait for a promise when the transaction has been aborted",
			});

		const storeName = this.trx_.objectStoreNames[0];
		if (!storeName) return work;

		let done = false;

		const poke = () => {
			if (done) return;

			try {
				const req = this.trx_.objectStore(storeName).count();

				req.onsuccess = () => {
					if (!done) poke();
				};

				req.onerror = () => {
					done = true;
				};
			} catch {
				done = true;
			}
		};

		poke();

		try {
			return await work;
		} finally {
			done = true;
		}
	}
}
