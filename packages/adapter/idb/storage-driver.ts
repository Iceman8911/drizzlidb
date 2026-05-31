/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { StorageDriver, StorageDriverOpenOptions } from "../base/base";
import type { IdbStorageConfig } from "./shared/config";
import { catchAndRethrowSynchronousErrors } from "./shared/error";
import { openedDatabases } from "./shared/state";
import { IdbStorageAdapter } from "./storage-adapter";
import { IdbStorageTransaction } from "./storage-transaction";

export class IdbStorageDriver implements StorageDriver {
	readonly #config: IdbStorageConfig;
	readonly #factory: IDBFactory;
	readonly #supportsDatabaseListGetter: boolean;

	constructor(
		idbFactory: IDBFactory = indexedDB,
		config?: Partial<IdbStorageConfig>,
	) {
		this.#config = { durability: "default", ...config };
		this.#factory = idbFactory;
		this.#supportsDatabaseListGetter =
			typeof this.#factory.databases === "function";
	}

	async delete(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const existing = openedDatabases.get(name);

			if (existing?.state === "pending")
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.DatabaseDeletionFailed,
					details: { db: name, reason: "blocked" },
					message:
						"Wait until the database is completely opened before deleting",
				});

			if (this.#supportsDatabaseListGetter) {
				return new Promise<void>((resolve, reject) => {
					const deletionRequest = this.#factory.deleteDatabase(name);

					deletionRequest.onsuccess = () => {
						openedDatabases.delete(name);

						resolve();
					};

					deletionRequest.onerror = () =>
						reject(
							new DrizzlidbError({
								cause: { cause: deletionRequest.error },
								code: DrizzlidbErrorCodeEnum.DatabaseDeletionFailed,
								details: { db: name, reason: "unknown" },
								message: deletionRequest.error?.message ?? "",
							}),
						);

					deletionRequest.onblocked = () =>
						reject(
							new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.DatabaseDeletionFailed,
								details: { db: name, reason: "blocked" },
								message: deletionRequest.error?.message ?? "",
							}),
						);
				});
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				await IDB_ES2020_FALLBACK.forgetDb(name);
			}
		});
	}

	async destroy(name: string): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			const data = openedDatabases.get(name);

			if (data && data.state !== "pending") {
				await data.db.close();
			}

			return this.delete(name);
		});
	}

	async list(): Promise<ReadonlyArray<string>> {
		return catchAndRethrowSynchronousErrors(async () => {
			if (this.#supportsDatabaseListGetter) {
				// See exceptions here: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases#exceptions
				const databases = await this.#factory.databases();

				const dbNames = databases.reduce<string[]>((names, { name }) => {
					if (name) names.push(name);

					return names;
				}, []);

				return dbNames;
			} else {
				const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

				return IDB_ES2020_FALLBACK.getDbList().map((val) => val.name);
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
				code: DrizzlidbErrorCodeEnum.DatabaseOpenConflict,
				details: { db: name, state: pending.state },
				message: `Database already exists with state: ${pending.state}. Consider calling '.close()' on it first`,
			});
		}

		openedDatabases.set(name, { state: "pending" });

		try {
			const isVersionToOpenExplictlyGiven = typeof versionToOpen === "number";

			const storedDbVersion = await this.#getStoredDbVersion(name);

			if (isVersionToOpenExplictlyGiven) {
				if (versionToOpen < 1)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
						details: {
							minExpected: 1,
							used: versionToOpen,
						},
						message: "Cannot open a database with a version lower than 1",
					});

				if (versionToOpen < storedDbVersion)
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
						details: {
							minExpected: storedDbVersion,
							used: versionToOpen,
						},
						message:
							"Cannot open a database with a lower version than what exists",
					});

				if (!Number.isFinite(versionToOpen) || !Number.isInteger(versionToOpen))
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
						details: {
							minExpected: 1,
							used: versionToOpen,
						},
						message:
							"Cannot open a database with a non-finite or fractional number",
					});
			}

			const shouldUpgrade = isVersionToOpenExplictlyGiven
				? versionToOpen > storedDbVersion
				: // If the db doesn't exist underneath, then an upgrade SHOULD happen, else it will default to the underlying version.
					!(await this.list()).includes(name);

			const openDbRequest = this.#factory.open(name, versionToOpen);

			return await new Promise<IdbStorageAdapter>((resolve, reject) => {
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

						void rememberDbFallback(versionToOpen).catch(() => {});

						return resolve(wrappedDb);
					}
				};

				openDbRequest.onupgradeneeded = async ({ newVersion, oldVersion }) => {
					const { result: db, transaction } = openDbRequest;

					if (!shouldUpgrade || !transaction) return;

					try {
						const wrappedDb = new IdbStorageAdapter(db, this.#config);

						transaction.oncomplete = () => {
							openedDatabases.set(name, {
								db: wrappedDb,
								state: "opened",
							});

							void rememberDbFallback(versionToOpen).catch(() => {});

							return resolve(wrappedDb);
						};

						transaction.onabort = () => {
							const { error } = transaction;

							switch (error?.name) {
								case "QuotaExceededError":
									return fail(
										new DrizzlidbError({
											code: DrizzlidbErrorCodeEnum.QuotaExceeded,
											message: "Storage quota exceeded",
										}),
									);

								default:
									return fail(
										new DrizzlidbError({
											code: DrizzlidbErrorCodeEnum.UpgradeError,
											details: {
												db: name,
												version: { new: newVersion, old: oldVersion },
											},
											message: "Database upgrade aborted",
										}),
									);
							}
						};

						attachSharedDbHandlers(db, wrappedDb);

						await onUpgrade?.({
							adapter: wrappedDb,
							newVersion: newVersion ?? versionToOpen ?? oldVersion,
							oldVersion,
							trx: new IdbStorageTransaction(transaction),
						});
					} catch (e) {
						try {
							transaction.abort();
						} catch {}

						fail(
							new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.UpgradeError,
								details: {
									db: name,
									version: { new: newVersion, old: oldVersion },
								},
								message: DrizzlidbError.#toStr(e),
							}),
						);
					}
				};

				openDbRequest.onblocked = ({ newVersion, oldVersion }) =>
					fail(
						new DrizzlidbError({
							code: DrizzlidbErrorCodeEnum.DatabaseBlocked,
							details: {
								db: name,
								version: { new: newVersion, old: oldVersion },
							},
							message: "Database blocked",
						}),
					);

				openDbRequest.onerror = () =>
					fail(DrizzlidbError.toInternalErr(openDbRequest.error));
			});
		} catch (e) {
			openedDatabases.delete(name);

			throw DrizzlidbError.toInternalErr(e);
		}
	}

	async #getStoredDbVersion(dbName: string): Promise<number> {
		if (this.#supportsDatabaseListGetter) {
			// Since the actual minimum valid db version is 1, intializing this variable to a value of 0 ensures that if db that doesn't exist, the upgrade WILL always occur.
			let storedVersion = 0;

			const dbs = await this.#factory.databases();

			for (const { name, version } of dbs) {
				if (dbName === name && version) {
					storedVersion = version;

					break;
				}
			}

			return storedVersion;
		} else {
			const { IDB_ES2020_FALLBACK } = await import("./idb-es2020-fallback");

			return IDB_ES2020_FALLBACK.getDbVersion(this.#factory, dbName);
		}
	}
}
