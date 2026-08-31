/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { createAdapterError } from "@/shared/error";

import type { StorageDriver, StorageDriverOpenOptions } from "../base/base";
import {
	catchAndRethrowSynchronousErrors,
	toAdapterError,
} from "../shared/error";
import type { IdbStorageConfig } from "./shared/config";
import { IdbDatabaseConnectionRegistry } from "./shared/connection-registry";
import { IdbStorageAdapter } from "./storage-adapter";
import { IdbStorageTransaction } from "./storage-transaction";

const MIN_DB_VERSION = 1;

const pendingDatabaseDeletions = new Set<string>();
const pendingDatabaseInitializations = new Map<
	string,
	Set<Promise<IdbStorageAdapter>>
>();
const onBlockedHandlers = new Map<
	string,
	StorageDriverOpenOptions["onBlocked"]
>();

export class IdbStorageDriver implements StorageDriver {
	/** Use a getter since top-level idb declarations throw in node before `fake-indexeddb` can polyfill it. */
	private static get factory_() {
		return indexedDB;
	}

	private readonly config_: IdbStorageConfig;
	private readonly supportsDatabaseListGetter_: boolean;

	constructor(
		config?: Partial<IdbStorageConfig> & {
			/** test-only: force the ES2020 fallback path even when `databases()` exists */
			forceFallback_?: boolean;
		},
	) {
		this.config_ = { durability: "default", ...config };
		this.supportsDatabaseListGetter_ = config?.forceFallback_
			? false
			: typeof IdbStorageDriver.factory_.databases === "function";
	}

	async delete(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			// No fail-fast on open connections or in-flight opens: per the spec
			// (§deleting-a-database) `deleteDatabase` fires versionchange at open
			// connections (→ onBlocking) and, if they stay open, `blocked`
			// (→ onBlocked) while the request stays pending until they close,
			// an error occurs, or cancel(). Only `open()` still guard-rails
			// on pendingDatabaseDeletions.
			pendingDatabaseDeletions.add(name);

			// Wait for in-flight opens to settle BEFORE enqueueing the delete
			// request: the per-name connection queue (§2.8.2) runs the delete
			// after the open anyway, and deleting a database that does not exist
			// yet is a no-op ("delete a database": if one exists. Otherwise,
			// return 0) — so the open must be allowed to create the database
			// first, or the delete would silently succeed without removing it.
			const pendingOpens = pendingDatabaseInitializations.get(name);

			if (pendingOpens) {
				await Promise.allSettled([...pendingOpens]);
			}

			if (this.supportsDatabaseListGetter_) {
				return new Promise<void>((resolve, reject) => {
					const deletionRequest =
						IdbStorageDriver.factory_.deleteDatabase(name);

					let didUserCancelDeletionAttempt = false;

					deletionRequest.onsuccess = () => {
						if (didUserCancelDeletionAttempt) return;

						resolve();
					};

					deletionRequest.onerror = () => {
						if (didUserCancelDeletionAttempt) return;

						reject(
							new DrizzlidbError({
								cause: deletionRequest.error,
								code: DrizzlidbErrorCodeEnum.AdapterError,
								// biome-ignore lint/style/noNonNullAssertion: <In error handlers the error in the request is always defined>
								message: deletionRequest.error!.message,
							}),
						);
					};

					deletionRequest.onblocked = ({ oldVersion }) =>
						onBlockedHandlers.get(name)?.({
							async cancel() {
								if (didUserCancelDeletionAttempt) return;

								didUserCancelDeletionAttempt = true;

								reject(
									new DrizzlidbError({
										code: DrizzlidbErrorCodeEnum.AdapterError,
										message: `Database deletion blocked for '${name}'`,
									}),
								);
							},
							reason: "delete",
							version: oldVersion,
						});
				}).finally(() => {
					// Always remove the pending deletion state and the registered onBlocked handler, regardless of how the request settled.
					pendingDatabaseDeletions.delete(name);

					onBlockedHandlers.delete(name);
				});
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				return IDB_ES2020_FALLBACK.deleteDb(
					IdbStorageDriver.factory_,
					name,
					(ctx) =>
						onBlockedHandlers.get(name)?.({
							async cancel() {
								ctx.cancel();
							},
							reason: "delete",
							version: ctx.version,
						}),
				)
					.then(() => {
						onBlockedHandlers.delete(name);

						return IDB_ES2020_FALLBACK.forgetDb(name);
					})
					.finally(() => {
						// Always remove the pending deletion state and the registered
						// onBlocked handler, regardless of how the request settled.
						pendingDatabaseDeletions.delete(name);

						onBlockedHandlers.delete(name);
					});
			}
		});
	}

	async destroy(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const promises: Promise<void>[] = [];

			// Close all open connections
			for (const adapter of IdbDatabaseConnectionRegistry.all(name)) {
				promises.push(adapter.close());
			}

			// Also close connections that are still opening once they finish.
			for (const promise of pendingDatabaseInitializations.get(name) ?? []) {
				promises.push(
					promise.then(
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
		return catchAndRethrowSynchronousErrors(async () => {
			if (this.supportsDatabaseListGetter_) {
				// See exceptions here: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases#exceptions
				const databases = await IdbStorageDriver.factory_.databases();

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
			version: possiblyGivenVersionToOpen,

			onBlocked,
			onBlocking,
			onUpgrade,
		}: StorageDriverOpenOptions = {},
	): Promise<IdbStorageAdapter> {
		if (pendingDatabaseDeletions.has(name))
			throw createAdapterError(
				`Database '${name}' is pending deletion and cannot be re-opened till it is deleted`,
			);

		onBlockedHandlers.set(name, onBlocked);

		const dbInitPromise = new Promise<IdbStorageAdapter>((resolve, reject) => {
			const isDbVersionExplictlyGiven =
				typeof possiblyGivenVersionToOpen === "number";

			const storedDbVersion = this.getStoredDbVersion_(name).then(
				(storedDbVersion) => {
					if (isDbVersionExplictlyGiven) {
						if (possiblyGivenVersionToOpen < MIN_DB_VERSION)
							throw createAdapterError(
								`Cannot open database '${name}' with a version lower than '${MIN_DB_VERSION}'. Used '${possiblyGivenVersionToOpen}'`,
							);

						if (possiblyGivenVersionToOpen < storedDbVersion)
							throw createAdapterError(
								`Cannot open database '${name}' with a lower version than '${storedDbVersion}'.Used '${possiblyGivenVersionToOpen}'`,
							);

						if (!Number.isInteger(possiblyGivenVersionToOpen))
							throw createAdapterError(
								`Cannot open database '${name}' with a non-integer version. Used '${possiblyGivenVersionToOpen}'`,
							);
					}

					const versionToOpen =
						(possiblyGivenVersionToOpen ?? storedDbVersion) || MIN_DB_VERSION;

					const attachSharedDbHandlers = (
						db: IDBDatabase,
						wrappedDb: IdbStorageAdapter,
					) => {
						const close = () => wrappedDb.close();

						db.onclose = () => IdbDatabaseConnectionRegistry.remove(wrappedDb);

						db.onversionchange = ({ newVersion, oldVersion }) => {
							onBlocking?.(
								pendingDatabaseDeletions.has(name)
									? {
											close,
											reason: "delete",
											version: oldVersion,
										}
									: {
											close,
											newVersion: newVersion ?? versionToOpen,
											oldVersion,
											reason: "upgrade",
										},
							);
						};
					};

					const fail = (err: DrizzlidbError) => reject(err);

					const rememberDbFallback = async (version: number) => {
						if (this.supportsDatabaseListGetter_) return;

						const { IDB_ES2020_FALLBACK } = await import(
							"./idb-es2020-fallback"
						);

						await IDB_ES2020_FALLBACK.rememberDb({ name, version });
					};

					const openDbRequest = IdbStorageDriver.factory_.open(
						name,
						possiblyGivenVersionToOpen,
					);

					let adapterFromUpgradeIfAny: IdbStorageAdapter | undefined;
					let didUserCancelOpenAttempt = false;

					// Wrapped adapter is ALWAYS resolved here, since `onsuccess` always runs after `onupgradeneeded` (if it runs). If `onupgradeneeded` does not run, the adapter is created here.
					openDbRequest.onsuccess = () => {
						const { result: db } = openDbRequest;

						if (didUserCancelOpenAttempt) {
							db.close();

							return;
						}

						const wrappedDb =
							adapterFromUpgradeIfAny ??
							new IdbStorageAdapter(db, this.config_);

						attachSharedDbHandlers(db, wrappedDb);

						return rememberDbFallback(versionToOpen).then(() => {
							IdbDatabaseConnectionRegistry.add(wrappedDb);

							resolve(wrappedDb);
						});
					};

					// Upgrade runs, but the wrapped adapter is not resolved here
					openDbRequest.onupgradeneeded = async ({
						newVersion,
						oldVersion,
					}) => {
						const { result: db, transaction } = openDbRequest;

						if (didUserCancelOpenAttempt || !transaction) {
							db.close();

							return;
						}

						const resolvedNewVersion = newVersion ?? versionToOpen;

						adapterFromUpgradeIfAny = new IdbStorageAdapter(db, this.config_);

						transaction.onabort = () => {
							fail(
								createAdapterError(
									`Upgrade aborted for database '${name}'. Attempted to upgrade from '${oldVersion}' to '${resolvedNewVersion}'`,
								),
							);
						};

						attachSharedDbHandlers(db, adapterFromUpgradeIfAny);

						try {
							await onUpgrade?.({
								adapter: adapterFromUpgradeIfAny,
								newVersion: resolvedNewVersion,
								oldVersion,
								trx: new IdbStorageTransaction(
									transaction,
									adapterFromUpgradeIfAny,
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

					openDbRequest.onblocked = ({ newVersion, oldVersion }) => {
						onBlocked?.({
							async cancel() {
								if (didUserCancelOpenAttempt) return;

								didUserCancelOpenAttempt = true;

								fail(
									createAdapterError(
										`Upgrade blocked for '${name}' (aborted by caller)`,
									),
								);
							},
							newVersion: newVersion ?? versionToOpen,
							oldVersion,
							reason: "upgrade",
						});
					};

					openDbRequest.onerror = () =>
						fail(toAdapterError(openDbRequest.error));
				},
			);

			storedDbVersion.catch((e) => {
				reject(toAdapterError(e));
			});
		}).finally(() => {
			const pendingDbs = pendingDatabaseInitializations.get(name);

			if (pendingDbs) {
				pendingDbs.delete(dbInitPromise);

				if (pendingDbs.size === 0) {
					pendingDatabaseInitializations.delete(name);
				}
			}
		});

		pendingDatabaseInitializations.set(
			name,
			(pendingDatabaseInitializations.get(name) ?? new Set()).add(
				dbInitPromise,
			),
		);

		return await dbInitPromise;
	}

	private async getStoredDbVersion_(dbName: string): Promise<number> {
		if (this.supportsDatabaseListGetter_) {
			// Since the actual minimum valid db version is 1, intializing this variable to a value of 0 ensures that if db that doesn't exist, the upgrade WILL always occur.
			let storedVersion = 0;

			const dbs = await IdbStorageDriver.factory_.databases();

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
				IdbStorageDriver.factory_,
				dbName,
			);
		}
	}
}
