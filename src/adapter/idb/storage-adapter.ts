/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type { StorageAdapter, StorageTransactionMode } from "../base/base";
import type { IdbStorageConfig } from "./shared/config";
import { IdbDatabaseConnectionRegistry } from "./shared/connection-registry";
import { promisifyTransaction } from "./shared/promisify";
import { IdbStorageSchema } from "./storage-schema";
import { IdbStorageTransaction } from "./storage-transaction";

const convertAndRejectError = (
	e: unknown,
	reject: (reason?: unknown) => void,
) => {
	// Errors we threw ourselves already carry the right code
	if (e instanceof DrizzlidbError) return reject(e);

	// Raw IndexedDB exceptions: map the ones callers reason about.
	if (e instanceof DOMException) {
		return reject(
			new DrizzlidbError({
				cause: e,
				code:
					e.name === "ConstraintError"
						? DrizzlidbErrorCodeEnum.AdapterError
						: DrizzlidbErrorCodeEnum.TransactionError,
				message: e.message,
			}),
		);
	}

	return reject(
		DrizzlidbError.toErr(e, DrizzlidbErrorCodeEnum.TransactionError),
	);
};

export class IdbStorageAdapter implements StorageAdapter {
	readonly name: string;
	readonly schema: IdbStorageSchema;
	readonly version: number;

	/** Whether the underlying database is open or not */
	private isOpen_ = true;

	constructor(
		private readonly db_: IDBDatabase,
		private readonly config_: IdbStorageConfig,
	) {
		this.name = db_.name;
		this.schema = new IdbStorageSchema(db_, config_);
		this.version = db_.version;
	}

	async close(): Promise<void> {
		if (!this.isOpen_) return;

		this.db_.close();

		IdbDatabaseConnectionRegistry.remove(this);

		// Wait a bit for transactions to auto-close
		await new Promise((res) => setTimeout(res));

		this.isOpen_ = false;
	}

	get isOpen(): boolean {
		return this.isOpen_;
	}

	async trx<TReturnVal>(
		tables: readonly [string, ...string[]],
		mode: StorageTransactionMode,
		/**
		 * NOTE: DO NOT AWAIT UNRELATED PROMISES (i.e any promise that doesn't directly come from the transaction argument), otherwise the transaction may auto-commit (and as of May 2026, this behaviour cannot be reliably controlled) and throw. */
		fn: (tx: IdbStorageTransaction) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		return new Promise((resolve, reject) => {
			try {
				const trx = this.db_.transaction(tables, mode, this.config_);

				const wrappedTrx = new IdbStorageTransaction(trx, this);

				const promisifiedRawTrx = promisifyTransaction({ trx });

				// Assuming we only `await` the transaction argument, there should be no risk of auto-commits
				fn(wrappedTrx)
					.then(async (result) => {
						// Wait for the transaction to complete or abort/error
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

						convertAndRejectError(e, reject);
					});
			} catch (e) {
				convertAndRejectError(e, reject);
			}
		});
	}
}
