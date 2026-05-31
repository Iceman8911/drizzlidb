/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { StorageAdapter, StorageTransactionMode } from "../base/base";
import type { IdbStorageConfig } from "./shared/config";
import {
	IdbDomExceptionEnum,
	normalizeDomException,
} from "./shared/dom-exception";
import { promisifyTransaction } from "./shared/promisify";
import { openedDatabases } from "./shared/state";
import { IdbStorageSchema } from "./storage-schema";
import { IdbStorageTransaction } from "./storage-transaction";

export class IdbStorageAdapter implements StorageAdapter {
	readonly name: string;
	readonly schema: IdbStorageSchema;
	readonly version: number;

	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;
	/** Whether the underlying database is open or not */
	#isOpen = true;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.name = db.name;
		this.schema = new IdbStorageSchema(db, config);
		this.version = db.version;

		this.#config = config;
		this.#db = db;
	}

	async close(): Promise<void> {
		if (this.#isOpen) {
			this.#db.close();

			const existing = openedDatabases.get(this.name);

			if (existing) existing.state = "closed";

			this.#isOpen = false;
		}

		// Wait a bit for transactions to close
		await new Promise((res) => setTimeout(res));
	}

	async trx<TReturnVal>(
		tables: readonly [string, ...string[]],
		mode: StorageTransactionMode,
		/**
		 * NOTE: DO NOT AWAIT UNRELATED PROMISES (i.e any promise that doesn't directly come from the transaction argument), otherwise the transaction may auto-commit (and as of May 2026, this behaviour cannot be reliably controlled) and throw. */
		fn: (tx: IdbStorageTransaction) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		return new Promise((resolve, reject) => {
			const mapError = (e: unknown) => {
				if (e instanceof DOMException) {
					const name = normalizeDomException(e).name;
					switch (name) {
						case IdbDomExceptionEnum.InvalidStateError:
							return reject(
								new DrizzlidbError({
									cause: { cause: e },
									code: DrizzlidbErrorCodeEnum.TransactionError,
									details: {
										mode: mode as StorageTransactionMode,
										name: this.name,
										reason: "db-closed",
										tables: [...tables],
									},
									message: DrizzlidbError.#toStr(e),
								}),
							);

						case IdbDomExceptionEnum.NotFoundError:
							return reject(
								new DrizzlidbError({
									cause: { cause: e },
									code: DrizzlidbErrorCodeEnum.TransactionError,
									details: {
										mode: mode as StorageTransactionMode,
										name: this.name,
										reason: "missing-table-or-index",
										tables: [...tables],
									},
									message: DrizzlidbError.#toStr(e),
								}),
							);
					}
				}

				return reject(DrizzlidbError.toInternalErr(e));
			};

			try {
				const trx = this.#db.transaction(tables, mode, this.#config);

				const wrappedTrx = new IdbStorageTransaction(trx);

				const promisifiedRawTrx = promisifyTransaction({ tables, trx: trx });

				// Assuming we only `await` the transaction argument, there should be no risk of auto-commits
				fn(wrappedTrx)
					.then(async (result) => {
						await promisifiedRawTrx;
						resolve(result);
					})
					.catch(async (e) => {
						try {
							// The transaction callback threw a non-idb error so it's likely something from the userland and we should abort the operation ASAP
							// Also don't fire the abort event since we explicitly just use it to rollback the transaction. Otherwise, a generic error gets thrown and messes up some stuff :p
							trx.onabort = () => {};
							await wrappedTrx.abort();
						} catch {}

						mapError(e);
					});
			} catch (e) {
				mapError(e);
			}
		});
	}
}
