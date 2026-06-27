/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { StorageDriver, StorageDriverOpenOptions } from "../base/base";
import {
	catchAndRethrowSynchronousErrors,
	toAdapterError,
} from "../shared/error";
import type { IdbStorageConfig } from "./shared/config";
import { openedDatabases } from "./shared/state";
import { IdbStorageAdapter } from "./storage-adapter";
import { IdbStorageTransaction } from "./storage-transaction";

const pendingDatabaseDeletions = new Set<string>();

export class IdbStorageDriver implements StorageDriver {
	/** Use a getter since top-level idb declarations throw in node before `fake-indexeddb` can polyfill it. */
	static get #factory() {
		return indexedDB;
	}

	readonly #config: IdbStorageConfig;
	readonly #supportsDatabaseListGetter: boolean;

	constructor(config?: Partial<IdbStorageConfig>) {
		this.#config = { durability: "default", stripMeta: false, ...config };
		this.#supportsDatabaseListGetter =
			typeof IdbStorageDriver.#factory.databases === "function";
	}

	async delete(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const existing = openedDatabases.get(name);

			if (existing) {
				switch (existing.state) {
					case "opened":
						throw new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.AdapterError,
							message: `Database '${name}' is open. Close it first with '.close()' or call '.destroy()'`,
						});
					case "pending":
						throw new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.AdapterError,
							message: `Database '${name}' is initializing. Wait until it is completely opened before calling '.destroy()' or '.close()' then '.delete()'`,
						});
				}
			}

			pendingDatabaseDeletions.add(name);

			if (this.#supportsDatabaseListGetter) {
				return new Promise<void>((resolve, reject) => {
					const deletionRequest =
						IdbStorageDriver.#factory.deleteDatabase(name);

					deletionRequest.onsuccess = () => {
						openedDatabases.delete(name);

						resolve();
					};

					deletionRequest.onerror = () =>
						reject(
							new DrizzlidbError({
								cause: deletionRequest.error,
								code: DrizzlidbErrorCodeEnum.AdapterError,
								// biome-ignore lint/style/noNonNullAssertion: <In error handlers the error in the request is always defined>
								message: deletionRequest.error!.message,
							}),
						);

					deletionRequest.onblocked = () =>
						reject(
							new DrizzlidbError({
								cause: deletionRequest.error,
								code: DrizzlidbErrorCodeEnum.AdapterError,
								message: deletionRequest.error?.message ?? ``,
							}),
						);
				}).finally(() => {
					pendingDatabaseDeletions.delete(name);
				});
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				return IDB_ES2020_FALLBACK.forgetDb(name).finally(() => {
					pendingDatabaseDeletions.delete(name);
				});
			}
		});
	}

	async destroy(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const data = openedDatabases.get(name);
			const promises: Promise<void>[] = [];

			if (data) {
				promises.push(
					data.state !== "pending"
						? data.db.close()
						: (data.promise?.then((db) => db.close()) ?? Promise.resolve()),
				);
			}

			await Promise.all(promises);

			return this.delete(name);
		});
	}

	async list(): Promise<ReadonlyArray<string>> {
		return catchAndRethrowSynchronousErrors(async () => {
			if (this.#supportsDatabaseListGetter) {
				// See exceptions here: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases#exceptions
				const databases = await IdbStorageDriver.#factory.databases();

				const dbNames = databases.reduce<string[]>((names, { name }) => {
					if (name) names.push(name);

					return names;
				}, []);

				return dbNames;
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				return (await IDB_ES2020_FALLBACK.getDbList()).map((val) => val.name);
			}
		});
	}

	async open(
		name: string,
		{
			onBlocking,
			onUpgrade,
			version: versionToOpen,
		}: StorageDriverOpenOptions = {},
	): Promise<IdbStorageAdapter> {
		const pending = openedDatabases.get(name);

		if (pending && pending.state !== "closed") {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Database '${name}' already exists with state: ${pending.state}. Consider calling '.close()' on it first`,
			});
		}

		if (pendingDatabaseDeletions.has(name))
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.AdapterError,
				message: `Database '${name}' is pending deletion and cannot be re-opened till it is deleted`,
			});

		openedDatabases.set(name, { state: "pending" });

		try {
			const isVersionToOpenExplictlyGiven = typeof versionToOpen === "number";

			const storedDbVersion = await this.#getStoredDbVersion(name);

			if (isVersionToOpenExplictlyGiven) {
				if (versionToOpen < 1)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.AdapterError,
						message: `Cannot open database '${name}' with a version lower than '1'. Used '${versionToOpen}'`,
					});

				if (versionToOpen < storedDbVersion)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.AdapterError,
						message: `Cannot open database '${name}' with a lower version than '${storedDbVersion}'.Used '${versionToOpen}'`,
					});

				if (!Number.isFinite(versionToOpen) || !Number.isInteger(versionToOpen))
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.AdapterError,
						message: `Cannot open database '${name}' with a non-finite or fractional number. Used '${versionToOpen}'`,
					});
			}

			const shouldUpgrade = isVersionToOpenExplictlyGiven
				? versionToOpen > storedDbVersion
				: // If the db doesn't exist underneath, then an upgrade SHOULD happen, else it will default to the underlying version.
					!(await this.list()).includes(name);

			const openDbRequest = IdbStorageDriver.#factory.open(name, versionToOpen);

			const promise = new Promise<IdbStorageAdapter>((resolve, reject) => {
				const attachSharedDbHandlers = (
					db: IDBDatabase,
					wrappedDb: IdbStorageAdapter,
				) => {
					db.onclose = () =>
						openedDatabases.set(name, {
							db: wrappedDb,
							state: "closed",
						});

					db.onversionchange = ({ newVersion, oldVersion }) =>
						onBlocking?.({
							newVersion: newVersion ?? versionToOpen ?? oldVersion,
							oldVersion,
						});
				};

				const fail = (err: DrizzlidbError) => {
					openedDatabases.delete(name);
					reject(err);
				};

				const rememberDbFallback = async (version = 1) => {
					if (this.#supportsDatabaseListGetter) return;

					const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");
					IDB_ES2020_FALLBACK.rememberDb({ name, version });
				};

				openDbRequest.onsuccess = () => {
					const { result: db } = openDbRequest;

					if (!shouldUpgrade) {
						const wrappedDb = new IdbStorageAdapter(db, this.#config);

						openedDatabases.set(name, {
							db: wrappedDb,
							state: "opened",
						});

						attachSharedDbHandlers(db, wrappedDb);

						return rememberDbFallback(versionToOpen).then(() =>
							resolve(wrappedDb),
						);
					}
				};

				openDbRequest.onupgradeneeded = async ({ newVersion, oldVersion }) => {
					const { result: db, transaction } = openDbRequest;

					if (!shouldUpgrade || !transaction) return;

					const resolvedNewVersion = newVersion ?? versionToOpen ?? 1;

					try {
						const wrappedDb = new IdbStorageAdapter(db, this.#config);

						transaction.oncomplete = () => {
							openedDatabases.set(name, {
								db: wrappedDb,
								state: "opened",
							});

							return rememberDbFallback(resolvedNewVersion).then(() =>
								resolve(wrappedDb),
							);
						};

						transaction.onabort = () => {
							fail(
								new DrizzlidbError({
									code: DrizzlidbErrorCodeEnum.AdapterError,
									message: `Upgrade aborted for database '${name}'. Attempted to upgrade from '${oldVersion}' to '${resolvedNewVersion}'`,
								}),
							);
						};

						attachSharedDbHandlers(db, wrappedDb);

						await onUpgrade?.({
							adapter: wrappedDb,
							newVersion: resolvedNewVersion,
							oldVersion,
							trx: new IdbStorageTransaction(
								transaction,
								wrappedDb,
								this.#config,
							),
						});
					} catch (e) {
						try {
							transaction.abort();
						} catch {}

						fail(
							new DrizzlidbError({
								cause: e,
								code: DrizzlidbErrorCodeEnum.AdapterError,
								message: `Upgrade aborted for database '${name}'. Attempted to upgrade from '${oldVersion}' to '${resolvedNewVersion}'`,
							}),
						);
					}
				};

				openDbRequest.onblocked = ({ newVersion, oldVersion }) =>
					fail(
						new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.AdapterError,
							message: `Upgrade blocked for database '${name}'. Attempted to upgrade from '${oldVersion}' to '${newVersion ?? versionToOpen ?? 1}'`,
						}),
					);

				openDbRequest.onerror = () => fail(toAdapterError(openDbRequest.error));
			});

			openedDatabases.set(name, { promise, state: "pending" });

			return await promise;
		} catch (e) {
			openedDatabases.delete(name);

			throw toAdapterError(e);
		}
	}

	async #getStoredDbVersion(dbName: string): Promise<number> {
		if (this.#supportsDatabaseListGetter) {
			// Since the actual minimum valid db version is 1, intializing this variable to a value of 0 ensures that if db that doesn't exist, the upgrade WILL always occur.
			let storedVersion = 0;

			const dbs = await IdbStorageDriver.#factory.databases();

			for (const { name, version } of dbs) {
				if (dbName === name && version) {
					storedVersion = version;

					break;
				}
			}

			return storedVersion;
		} else {
			const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

			return IDB_ES2020_FALLBACK.getDbVersion(
				IdbStorageDriver.#factory,
				dbName,
			);
		}
	}
}
