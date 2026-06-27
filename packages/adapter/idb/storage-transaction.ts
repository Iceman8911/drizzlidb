/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { GenericObject } from "../../core/src/shared/types/util";
import type { StorageTransaction, StorageTransactionMode } from "../base";
import type { IdbStorageConfig } from "./shared/config";
import type { IdbStorageAdapter } from "./storage-adapter";
import { IdbStorageTable } from "./storage-table";

export class IdbStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;
	readonly #adapter: IdbStorageAdapter;
	readonly #config: IdbStorageConfig;
	readonly #trx: IDBTransaction;

	#isAborted = false;
	#isCommitted = false;

	constructor(
		transaction: IDBTransaction,
		adapter: IdbStorageAdapter,
		config: IdbStorageConfig,
	) {
		this.#trx = transaction;
		this.#adapter = adapter;
		this.#config = config;
		this.mode = transaction.mode as StorageTransactionMode;
	}

	get trx() {
		return this.#trx;
	}

	async abort(_reason?: unknown): Promise<void> {
		if (this.#isAborted)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot abort a transction more than once",
			});

		this.#trx.abort();
		this.#isAborted = true;
	}

	async commit(): Promise<void> {
		if (this.#isCommitted)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Cannot commit a transction more than once",
			});

		if (typeof this.#trx.commit === "function") {
			this.#trx.commit();
			this.#isCommitted = true;
			return;
		}

		// Best effort attempt to force a commit
		return new Promise((res, rej) => {
			const commitAndResolve = () => {
				this.#isCommitted = true;
				res();
			};

			this.#trx.oncomplete = () => commitAndResolve();
			this.#trx.onerror = () => rej(this.#trx.error);
			this.#trx.onabort = () => rej();

			// Resolve a new task after a few milliseconds at worst
			setTimeout(commitAndResolve, 10);
		});
	}

	table<T extends GenericObject = GenericObject>(
		name: string,
	): IdbStorageTable<T> {
		return new IdbStorageTable<T>(
			this.#trx.objectStore(name),
			this.#adapter.schema,
			this.#config,
		);
	}

	async waitFor<TReturnVal>(work: Promise<TReturnVal>): Promise<TReturnVal> {
		if (this.#isCommitted)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "inactive" },
				message:
					"Cannot wait for a promise when the transaction has been committed",
			});

		if (this.#isAborted)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				details: { reason: "aborted" },
				message:
					"Cannot wait for a promise when the transaction has been aborted",
			});

		const storeName = this.#trx.objectStoreNames[0];
		if (!storeName) return work;

		let done = false;

		const poke = () => {
			if (done) return;

			try {
				const req = this.#trx.objectStore(storeName).count();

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
