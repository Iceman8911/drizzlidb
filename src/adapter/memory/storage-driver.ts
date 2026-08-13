import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type {
	StorageAdapter,
	StorageDriver,
	StorageDriverOpenOptions,
} from "../base/base";
import { MemoryStore } from "./memory-store";
import { MemoryStorageAdapter } from "./storage-adapter";
import { MemoryStorageTransaction } from "./storage-transaction";

const dbRegistry = new Map<
	string,
	{ adapter: MemoryStorageAdapter; store: MemoryStore; version: number }
>();

/** Tracks database versions across open/close cycles. */
const dbVersions = new Map<string, number>();

/** Persists store data across open/close cycles. */
const dbStores = new Map<string, MemoryStore>();

export class MemoryStorageDriver implements StorageDriver {
	/** Set of database names currently being deleted. */
	private deleting_ = new Set<string>();

	async delete(name: string): Promise<void> {
		if (dbRegistry.has(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Cannot delete database "${name}" while it is open`,
			});
		}
		if (this.deleting_.has(name)) {
			// Already being deleted — wait for it.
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
		const entry = dbRegistry.get(name);
		if (entry) {
			await entry.adapter.close();
			dbRegistry.delete(name);
		}
		dbVersions.delete(name);
		dbStores.delete(name);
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

		if (dbRegistry.has(name)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Database "${name}" is already open`,
			});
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

		// Reuse existing store if available, otherwise create a new one.
		let store = dbStores.get(name);
		if (!store) {
			store = new MemoryStore(currentVersion);
			dbStores.set(name, store);
		}

		const adapter = new MemoryStorageAdapter(name, store, () => {
			dbRegistry.delete(name);
		});

		dbRegistry.set(name, { adapter, store, version: requestedVersion });
		dbVersions.set(name, requestedVersion);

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
				dbRegistry.delete(name);
				// A failed upgrade must not poison future opens: the partial store and version would otherwise be reused, silently skipping the upgrade (and the schema it creates).
				dbStores.delete(name);
				dbVersions.delete(name);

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
	}
}
