import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageAdapter,
	StorageDriver,
	StorageDriverOpenOptions,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import { MemoryStore } from "./memory-store";
import { MemoryStorageAdapter } from "./storage-adapter";
import { MemoryStorageTransaction } from "./storage-transaction";

const dbRegistry = new Map<string, Set<MemoryStorageAdapter>>();
const pendingInitializations = new Map<string, Set<Promise<StorageAdapter>>>();

/** Per-connection `onBlocking` handlers, keyed by adapter identity. */
const blockingHandlers = new WeakMap<
	MemoryStorageAdapter,
	NonNullable<StorageDriverOpenOptions["onBlocking"]>
>();

/** Tracks database versions across open/close cycles. */
const dbVersions = new Map<string, number>();

/** Persists store data across open/close cycles. */
const dbStores = new Map<string, MemoryStore>();

export class MemoryStorageDriver implements StorageDriver {
	/** Set of database names currently being deleted. */
	private deleting_ = new Set<string>();

	async delete(name: string): Promise<void> {
		if (pendingInitializations.has(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Database '${name}' is initializing. Wait until it is completely opened before calling '.destroy()' or '.close()' then '.delete()'`,
			});
		}
		if (dbRegistry.has(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Database '${name}' is open. Close it first with '.close()' or call '.destroy()'`,
			});
		}
		if (this.deleting_.has(name)) {
			// A delete of this name is already in flight — treat it as this
			// call's completion (matches the concurrent-deletes contract).
			await new Promise((resolve) => setTimeout(resolve, 0));
			return;
		}
		this.deleting_.add(name);
		// Yield to allow concurrent open() to see the deleting state.
		await new Promise((resolve) => setTimeout(resolve, 0));
		dbVersions.delete(name);
		dbStores.delete(name);
		this.deleting_.delete(name);
	}

	async destroy(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const promises: Promise<void>[] = [];

			// Close all live connections.
			for (const adapter of dbRegistry.get(name) ?? []) {
				promises.push(adapter.close());
			}

			// Also close connections that are still opening once they finish.
			for (const pending of pendingInitializations.get(name) ?? []) {
				promises.push(
					pending.then(
						(adapter) => adapter.close(),
						// Ignore failed opens; the database is being deleted anyway.
						() => {},
					),
				);
			}

			await Promise.all(promises);

			return this.delete(name);
		});
	}

	async list(): Promise<ReadonlyArray<string>> {
		return [...dbVersions.keys()];
	}

	async open(
		name: string,
		options?: StorageDriverOpenOptions,
	): Promise<StorageAdapter> {
		// Validate version
		if (options?.version !== undefined) {
			const v = options.version;
			if (
				typeof v !== "number" ||
				!Number.isFinite(v) ||
				!Number.isInteger(v) ||
				v <= 0
			) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.AdapterError,
					message: `Invalid version: ${v}`,
				});
			}
		}

		if (this.deleting_.has(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Cannot open database "${name}" while it is being deleted`,
			});
		}

		const currentVersion = dbVersions.get(name) ?? 0;
		const requestedVersion =
			options?.version ?? (currentVersion > 0 ? currentVersion : 1);

		if (requestedVersion < currentVersion) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Cannot downgrade database "${name}" from version ${currentVersion} to ${requestedVersion}`,
			});
		}

		// Register the open as pending BEFORE any async work so delete() sees it.
		const initPromise = (async () => {
			// Version blocking: opening above the stored version while other
			// connections are live mirrors IndexedDB — the EXISTING connections'
			// own `onBlocking` handlers fire (their versionchange moment), and
			// if they don't close, this open fires `onBlocked` and stays pending
			// until they close or `cancel()` is called.
			const blockers = dbRegistry.get(name);
			if (requestedVersion > currentVersion && blockers?.size) {
				const closePromises: Promise<void>[] = [];
				let doCancel: () => void = () => {};

				const cancelledPromise = new Promise<never>((_, reject) => {
					doCancel = () => {
						reject(
							new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.AdapterError,
								message: `Upgrade blocked for '${name}' (aborted by caller)`,
							}),
						);
					};
				});

				for (const blocker of [...blockers]) {
					const handler = blockingHandlers.get(blocker);
					handler?.({
						close: () => {
							const p = blocker.close();
							closePromises.push(p);
							return p;
						},
						newVersion: requestedVersion,
						oldVersion: currentVersion,
					});
				}

				if (dbRegistry.get(name)?.size) {
					options?.onBlocked?.({
						cancel: doCancel,
						newVersion: requestedVersion,
						oldVersion: currentVersion,
					});

					// Settle when every blocking connection closes (the driver
					// awaits the actual close promises — no timer polling), or
					// when cancel() rejects the race.
					await Promise.race([
						cancelledPromise,
						Promise.all(closePromises).then(() => undefined),
					]);
				}
			}

			// Reuse existing store if available, otherwise create a new one.
			let store = dbStores.get(name);
			if (!store) {
				store = new MemoryStore(currentVersion);
				dbStores.set(name, store);
			}

			const adapter = new MemoryStorageAdapter(name, store, () => {
				const adapters = dbRegistry.get(name);
				adapters?.delete(adapter);
				if (!adapters?.size) dbRegistry.delete(name);
			});

			// Add to the live set immediately on completion.
			const adapters = dbRegistry.get(name) ?? new Set();
			adapters.add(adapter);
			dbRegistry.set(name, adapters);
			dbVersions.set(name, requestedVersion);

			// Remember this connection's own onBlocking for future upgraders.
			if (options?.onBlocking) {
				blockingHandlers.set(adapter, options.onBlocking);
			}

			// Run upgrade if version increased.
			if (requestedVersion > currentVersion && options?.onUpgrade) {
				adapter.markSchemaInUpgrade(true);
				// Upgrade transaction has an empty scope — allows any table access.
				const tx = new MemoryStorageTransaction(store, "readwrite", []);
				try {
					await options.onUpgrade({
						adapter,
						newVersion: requestedVersion,
						oldVersion: currentVersion,
						trx: tx,
					});
					await tx.commit();
					store.version_ = requestedVersion;
				} catch (e) {
					if (!tx.hasEnded) {
						try {
							await tx.abort(e);
						} catch {
							/* abort throws, swallow it */
						}
					}
					// Remove only THIS adapter (others may be live).
					const adapters = dbRegistry.get(name);
					adapters?.delete(adapter);
					if (!adapters?.size) dbRegistry.delete(name);
					// A failed upgrade must not poison future opens: the partial store and version would otherwise be reused, silently skipping the upgrade (and the schema it creates).
					dbStores.delete(name);
					dbVersions.delete(name);

					// Preserve the original error if it's already a DrizzlidbError
					// (avoid double-wrapping, which confuses unhandled-rejection
					// reporting in some runners).
					if (e instanceof DrizzlidbError) throw e;
					throw new DrizzlidbError({
						cause: e,
						code: DrizzlidbErrorCodeEnum.AdapterError,
						message: `Upgrade aborted for database '${name}'. Attempted to upgrade from '${currentVersion}' to '${requestedVersion}'`,
					});
				} finally {
					adapter.markSchemaInUpgrade(false);
				}
			} else {
				store.version_ = requestedVersion;
			}

			return adapter;
		})();

		// Track the in-flight open for delete()/destroy() fail-fast.
		const pending = pendingInitializations.get(name) ?? new Set();
		pending.add(initPromise);
		pendingInitializations.set(name, pending);

		// Cleanup on settle. Attach a no-op catch so the derived promise's
		// rejection is handled — otherwise a failed open surfaces as an
		// unhandled rejection even though `initPromise` itself is awaited.
		initPromise
			.finally(() => {
				const pendingDbs = pendingInitializations.get(name);
				pendingDbs?.delete(initPromise);
				if (!pendingDbs?.size) pendingInitializations.delete(name);
			})
			.catch(() => {});

		return initPromise;
	}
}
