/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type { GenericObject } from "../../core/src/shared/types/util";
import type { StorageTransaction, StorageTransactionMode } from "../base";
import { IdbStorageTable } from "./storage-table";

export class IdbStorageTransaction implements StorageTransaction {
	readonly mode: StorageTransactionMode;

	readonly #trx: IDBTransaction;

	constructor(transaction: IDBTransaction) {
		this.#trx = transaction;
		this.mode = transaction.mode as StorageTransactionMode;
	}

	get trx() {
		return this.#trx;
	}

	async abort(_reason?: unknown): Promise<void> {
		this.#trx.abort();
	}

	async commit(): Promise<void> {
		if (typeof this.#trx.commit === "function") {
			return this.#trx.commit();
		}

		// Best effort attempt to force a commit
		return new Promise((res, rej) => {
			this.#trx.oncomplete = () => res();
			this.#trx.onerror = () => rej(this.#trx.error);
			this.#trx.onabort = () => rej(this.#trx.error);

			// Resolve a new task after a few milliseconds at worst
			setTimeout(res, 10);
		});
	}

	table<T extends GenericObject = GenericObject>(
		name: string,
	): IdbStorageTable<T> {
		return new IdbStorageTable<T>(this.#trx.objectStore(name));
	}

	async waitFor<TReturnVal>(work: Promise<TReturnVal>): Promise<TReturnVal> {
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
