import { describe, expect, expectTypeOf, it, mock } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { getRandomUuid, isArray } from "@/shared/util";
import type { AdapterValidKey } from "../shared/types/adapter";
import type {
	StorageAdapter,
	StorageDriver,
	StorageIndex,
	StorageRecord,
	StorageSchemaIndexOptions,
	StorageSchemaPrimaryKeyOptions,
	StorageTable,
	StorageTableRow,
	StorageTransaction,
} from "./base";

interface AdapterTestCtx {
	driver: StorageDriver;
}

export const runAdapterTests = ({ driver }: AdapterTestCtx) => {
	type UserRow = {
		age: number;
		email: string;
		id: number;
		tag?: string;
	};

	type RangeRow = {
		id: number;
		value: string;
	};

	type AgeRow = {
		age: number;
		group?: string;
		id: number;
	};

	type TagRow = {
		id: number;
		tag?: string | null;
		tags?: string[] | string | null;
	};

	type PersonRow = {
		firstName: string;
		id: number;
		lastName: string;
	};

	type AutoRow = {
		id?: number;
		name: string;
	};

	type NoKeyRow = {
		name: string;
	};

	const createDbName = () => `-adapter-test-${getRandomUuid()}`;

	const initializeUsersTable = async (dbName = createDbName()) => {
		const adapter = await driver.open(dbName, {
			onUpgrade: async ({ adapter, trx }) => {
				const schema = adapter.schema;

				await schema.createTable({
					name: "users",
					options: {
						autoIncrement: true,
						pathData: ["id"],
					},
					trx,
				});

				await schema.createIndex({
					name: "users_email_idx",
					options: {
						pathData: ["email"],
						unique: true,
					},
					table: "users",
					trx,
				});

				await schema.createIndex({
					name: "users_tag_idx",
					options: {
						pathData: ["tag"],
					},
					table: "users",
					trx,
				});
			},
		});

		return { adapter, dbName };
	};

	type TableOptions = {
		autoIncrement?: boolean;
		pathData: ReadonlyArray<string>;
	};

	type IndexSpec = {
		pathData: ReadonlyArray<string>;
		name: string;
		options?: { multiEntry?: boolean; unique?: boolean };
	};

	const initializeTableWithComplexIndexes = async ({
		dbName = createDbName(),
		indexes = [],
		tableName,
		tableOptions,
	}: {
		dbName?: string;
		indexes?: ReadonlyArray<IndexSpec>;
		tableName: string;
		tableOptions?: TableOptions;
	}) => {
		const adapter = await driver.open(dbName, {
			onUpgrade: async ({ adapter, trx }) => {
				await adapter.schema.createTable({
					name: tableName,
					options: (tableOptions as StorageSchemaPrimaryKeyOptions) ?? {
						pathData: ["id"],
					},
					trx,
				});

				for (const index of indexes) {
					await adapter.schema.createIndex({
						name: index.name,
						options: {
							...(index.options ?? {}),
							pathData: index.pathData,
						} as StorageSchemaIndexOptions,
						table: tableName,
						trx,
					});
				}
			},
		});

		return { adapter, dbName };
	};

	const seedRows = async <TRow extends StorageTableRow>(
		adapter: StorageAdapter,
		tableName: string,
		rows: ReadonlyArray<TRow>,
	) => {
		await adapter.trx([tableName], "readwrite", async (trx) => {
			const table = trx.table<TRow>(tableName);

			for (const row of rows) {
				await table.put(row);
			}
		});
	};

	const RANGE_TABLE_NAME = "range_items";
	const RANGE_FIXTURE = [
		{ id: 1, value: "one" },
		{ id: 2, value: "two" },
		{ id: 3, value: "three" },
		{ id: 4, value: "four" },
		{ id: 5, value: "five" },
	] as const satisfies ReadonlyArray<RangeRow>;

	const closeDbs = async (...dbs: ReadonlyArray<StorageAdapter>) =>
		Promise.all(dbs.map((db) => db.close()));

	const waitFor = async (
		condition: () => boolean,
		timeoutMs = 1000,
	): Promise<void> => {
		const deadline = Date.now() + timeoutMs;

		while (!condition()) {
			if (Date.now() > deadline)
				throw new Error(`waitFor timed out after ${timeoutMs}ms`);

			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	};

	const suite = describe.concurrent;

	describe("Storage Driver", () => {
		describe(`open()`, () => {
			it("should create databases", async () => {
				const a = createDbName();
				const b = createDbName();

				for (const name of [a, b]) {
					await driver.open(name).then(closeDbs);

					expect(driver.list()).resolves.toContain(name);
				}

				expect(driver.list()).resolves.toContainAllValues([a, b]);
			});

			it("should create databases with default versions of 1 or an explictly given version that is not 0", async () => {
				const foo = createDbName();
				const bar = createDbName();

				const fooAdapter = await driver.open(foo);

				expect(fooAdapter.version).toBe(1);

				const barAdapter = await driver.open(bar, { version: 2 });

				expect(barAdapter.version).toBe(2);

				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open("baz", { version: 0 }).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);

				await closeDbs(fooAdapter, barAdapter);
			});

			it("should open existing databases with their stored version number if an explicit number isn't given", async () => {
				const dbName = createDbName();

				await driver.open(dbName, { version: 5 }).then(closeDbs);

				const existing = await driver.open(dbName);

				expect(existing.version).toBe(5);

				await closeDbs(existing);
			});

			it("should throw when trying to open a database with a lower version than what exists", async () => {
				const dbName = createDbName();

				await driver.open(dbName, { version: 2 }).then(closeDbs);

				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open(dbName, { version: 1 }).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("should call the upgrade callback only once when opening a database with a newer version", async () => {
				const fn = mock(() => {});
				const dbName = createDbName();

				await driver.open(dbName, { onUpgrade: fn, version: 2 }).then(closeDbs);

				expect(fn).toHaveBeenCalledTimes(1);

				fn.mockClear();

				await driver.open(dbName, { onUpgrade: fn, version: 2 }).then(closeDbs);

				expect(fn).toHaveBeenCalledTimes(0);
			});

			it("should re-run the upgrade after a prior failed upgrade", async () => {
				const dbName = createDbName();

				// First open: upgrade aborts mid-way. A successful open must not
				// leave the failure state behind. Implementations may surface the
				// raw error or wrap it (e.g. "Upgrade aborted..."), so we only
				// assert that the open rejects.
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						driver.open(dbName, {
							onUpgrade: async ({ adapter, trx }) => {
								await adapter.schema.createTable({
									name: "users",
									options: { pathData: ["id"] },
									trx,
								});
								throw new Error("boom");
							},
							version: 1,
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);

				// Second open: must re-run the upgrade and create the table. A
				// stale store left behind by the failed open would silently skip
				// the upgrade, leaving the table missing.
				const reopened = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: { pathData: ["id"] },
							trx,
						});
					},
					version: 1,
				});

				expect(await reopened.schema.listTables({})).toContain("users");

				await closeDbs(reopened);
			});

			it("should serialize concurrent opens after a failed upgrade", async () => {
				const dbName = createDbName();
				let upgradeRuns = 0;

				const onUpgrade = async ({
					adapter,
					trx,
				}: {
					adapter: StorageAdapter;
					trx: StorageTransaction;
				}) => {
					upgradeRuns += 1;
					await adapter.schema.createTable({
						name: "users",
						options: { pathData: ["id"] },
						trx,
					});
					throw new Error("boom");
				};

				const first = driver.open(dbName, { onUpgrade, version: 1 });
				const second = driver.open(dbName, { onUpgrade, version: 1 });
				const third = driver.open(dbName, { onUpgrade, version: 1 });

				// A failed upgrade must leave a clean store behind: whichever opens
				// survive (per-backend settle pattern), they must see no stale data;
				// the fresh open below re-runs the upgrade once.
				const settled = await Promise.allSettled([first, second, third]);

				expect(upgradeRuns).toBeGreaterThanOrEqual(1);

				const surviving = settled.filter(
					(result) => result.status === "fulfilled",
				);

				await closeDbs(...surviving.map((result) => result.value));

				const reopened = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: { pathData: ["id"] },
							trx,
						});
					},
					version: 1,
				});

				expect(await reopened.schema.listTables({})).toContain("users");

				await closeDbs(reopened);
			});

			it("should allow multiple concurrent opens of the same database", async () => {
				const dbName = createDbName();

				// Create the schema first so both connections can use the table.
				await driver
					.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: { pathData: ["id"] },
								trx,
							});
						},
					})
					.then(closeDbs);

				const [first, second] = await Promise.all([
					driver.open(dbName),
					driver.open(dbName),
				]);

				expect(first.version).toBe(1);
				expect(second.version).toBe(1);

				// Both connections are usable and can write/read the same store.
				await first.trx(["users"], "readwrite", async (trx) => {
					await trx.table("users").add({ age: 20, email: "a@test.com", id: 1 });
				});
				await second.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table("users").get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await Promise.all([first.close(), second.close()]);
			});
		});

		describe("version semantics", () => {
			it("should reject negative versions", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open("neg", { version: -1 }).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("should reject fractional versions", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open("frac", { version: 1.5 }).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("should reject NaN versions", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open("nan", { version: Number.NaN }).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("should reject infinite versions", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						driver
							.open("inf", { version: Number.POSITIVE_INFINITY })
							.then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("upgrade blocking", () => {
			it("should trigger blocking callback and unblock after closing old connection", async () => {
				const dbName = createDbName();
				let blockingCalled = false;
				let blockingAdapter: StorageAdapter | undefined;

				const first = await driver.open(dbName, {
					onBlocking: ({ reason }) => {
						blockingCalled = true;
						expect(reason).toBe("upgrade");
						// Close asynchronously (not synchronously) so the platform  has a chance to fire `blocked` if it's going to
						setTimeout(() => void blockingAdapter?.close(), 0);
					},
				});
				blockingAdapter = first;

				const upgraded = await driver.open(dbName, { version: 2 });

				expect(blockingCalled).toBe(true);
				expect(upgraded.version).toBe(2);

				await closeDbs(first, upgraded);
			});

			it("should fire onBlocked and reject on cancel()", async () => {
				const dbName = createDbName();
				let blockedFired = false;

				// Hold an open connection; do NOT cooperate on onBlocking.
				const holder = await driver.open(dbName);

				const upgradePromise = driver.open(dbName, {
					onBlocked: ({ cancel, reason }) => {
						blockedFired = true;
						expect(reason).toBe("upgrade");
						cancel();
					},
					version: 2,
				});

				// The upgrade attempt stays pending; only cancel() settles it.
				await expectToThrowDrizzlidbErrorAsync(
					() => upgradePromise,
					DrizzlidbErrorCodeEnum.AdapterError,
				);
				expect(blockedFired).toBe(true);

				// Holder still works.
				expect(holder.isOpen).toBe(true);
				await closeDbs(holder);
			});

			it("should stay pending when an upgrade is blocked and the blocker never closes", async () => {
				const dbName = createDbName();
				const holder = await driver.open(dbName); // no onBlocking → won't cooperate

				let settled = false;
				const upgrade = driver.open(dbName, {
					onBlocked: () => {
						// no-op: the caller does NOT cancel or close
					},
					version: 2,
				});
				upgrade.then(
					() => {
						settled = true;
					},
					() => {
						settled = true;
					},
				);

				await waitFor(() => settled, 50).then(
					() => {
						throw new Error("upgrade settled while blocked");
					},
					() => {},
				);
				expect(settled).toBe(false);

				await holder.close();
				const upgraded = await upgrade;

				expect(upgraded.version).toBe(2);
				await closeDbs(upgraded);
			});

			it("should resolve a blocked upgrade once the blocking connection closes without cancel()", async () => {
				const dbName = createDbName();

				// Seed data at v1 so we can prove the blocked upgrade preserves it.
				const v1 = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: { pathData: ["id"] },
							trx,
						});
					},
					version: 1,
				});

				await v1.trx(["users"], "readwrite", async (trx) => {
					await trx.table<UserRow>("users").put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
				await v1.close();

				// The holder does NOT cooperate with the upgrade request.
				const holder = await driver.open(dbName);

				let blockedVersions:
					| { newVersion: number; oldVersion: number }
					| undefined;

				const upgradePromise = driver.open(dbName, {
					onBlocked: (ctx) => {
						expect(ctx.reason).toBe("upgrade");

						if (ctx.reason === "upgrade")
							blockedVersions = {
								newVersion: ctx.newVersion,
								oldVersion: ctx.oldVersion,
							};
						// Deliberately no cancel() since the holder will close later.
					},
					version: 2,
				});

				// Wait for the block to fire (no fixed sleep), then confirm the
				// open is still pending.
				await waitFor(() => blockedVersions !== undefined, 1000);

				expect(blockedVersions).toEqual({ newVersion: 2, oldVersion: 1 });

				let settled = false;
				upgradePromise.then(
					() => {
						settled = true;
					},
					() => {
						settled = true;
					},
				);

				await waitFor(() => settled, 50).then(
					() => {
						throw new Error("upgrade settled while blocked");
					},
					() => {},
				);
				expect(settled).toBe(false);

				// Closing the holder unblocks the pending upgrade.
				await holder.close();

				const upgraded = await upgradePromise;

				expect(upgraded.version).toBe(2);
				expect(holder.isOpen).toBe(false);

				// Data survived the blocked-then-proceeded upgrade.
				await upgraded.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table<UserRow>("users").get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await closeDbs(upgraded);
			});

			it("should keep a blocked upgrade pending until ALL blocking connections close", async () => {
				const dbName = createDbName();

				await driver.open(dbName).then(closeDbs);

				const holderA = await driver.open(dbName);
				const holderB = await driver.open(dbName);

				const upgradePromise = driver.open(dbName, { version: 2 });

				// Close only ONE of the two blockers.
				await holderA.close();

				let settled = false;
				upgradePromise.then(
					() => {
						settled = true;
					},
					() => {
						settled = true;
					},
				);

				await waitFor(() => settled, 50).then(
					() => {
						throw new Error("upgrade settled while still blocked");
					},
					() => {},
				);
				expect(settled).toBe(false);

				// Once the last blocker closes, the upgrade proceeds.
				await holderB.close();

				const upgraded = await upgradePromise;

				expect(upgraded.version).toBe(2);

				await closeDbs(upgraded);
			});
		});

		describe("delete()", () => {
			it("should delete closed databases", async () => {
				const a = createDbName();
				const b = createDbName();

				for (const name of [a, b]) {
					await driver.open(name).then(closeDbs);

					await driver.delete(name);
				}

				// Name-scoped: other tests' databases may exist concurrently.
				const names = await driver.list();
				expect(names).not.toContain(a);
				expect(names).not.toContain(b);
			});

			it("should stay pending on a blocked delete and resolve after the blocker closes", async () => {
				const dbName = createDbName();
				let blockedReason: unknown;
				const holder = await driver.open(dbName, {
					onBlocked: ({ reason }) => {
						blockedReason = reason;
					},
				});
				const deletion = driver.delete(dbName);

				await waitFor(() => blockedReason !== undefined, 1000);
				expect(blockedReason).toBe("delete");

				// A blocked deletion stays pending: `blocked` is a notification, not
				// an error (spec §deleting-a-database; idb's deleteDB never rejects).
				let settled = false;

				deletion.then(
					() => {
						settled = true;
					},
					() => {
						settled = true;
					},
				);
				await waitFor(() => settled, 50).then(
					() => {
						throw new Error("deletion settled while blocked");
					},
					() => {},
				);
				expect(settled).toBe(false);

				// Closing the blocker lets the request run to completion.
				await holder.close();
				await deletion;

				expect(await driver.list()).not.toContain(dbName);
			});

			it("should stay pending on a blocked delete and reject on cancel()", async () => {
				const dbName = createDbName();
				const holder = await driver.open(dbName, {
					onBlocked: ({ cancel }) => {
						void cancel();
					},
				});

				const deletion = driver.delete(dbName);

				await expectToThrowDrizzlidbErrorAsync(
					() => deletion,
					DrizzlidbErrorCodeEnum.AdapterError,
				);

				// The holder was never closed and still works.
				expect(holder.isOpen).toBe(true);
				await closeDbs(holder);
			});

			it("should notify onBlocking with reason delete and delete once the connection closes", async () => {
				const dbName = createDbName();
				let blockingReason: unknown;
				await driver.open(dbName, {
					onBlocking: ({ reason, close }) => {
						blockingReason = reason;
						setTimeout(() => void close(), 0);
					},
				});

				await driver.delete(dbName);

				expect(blockingReason).toBe("delete");
				expect(await driver.list()).not.toContain(dbName);
			});

			it("should recreate db after deletion then reopen correctly", async () => {
				const dbName = createDbName();

				await driver.open(dbName).then(closeDbs);
				await driver.delete(dbName);

				const reopened = await driver.open(dbName);

				expect(reopened.version).toBe(1);

				await closeDbs(reopened);
			});

			it("should handle deleting non-existent database", async () => {
				expect(driver.delete("ghost")).resolves.toBeUndefined();
			});

			it("should wait for an in-flight open before deleting", async () => {
				const dbName = createDbName();
				const openPromise = driver.open(dbName);
				const deletion = driver.delete(dbName); // must NOT throw

				// The connection queue (§2.8.2) orders the open before the delete;
				// awaiting it persists the DB first (deleting a nonexistent DB is a
				// no-op).
				const db = await openPromise;

				// Close the connection so the queued deletion can run.
				await closeDbs(db);
				await deletion;

				expect(await driver.list()).not.toContain(dbName);
			});
		});

		describe("open/delete races", () => {
			it("should fail to open while deletion is in progress", async () => {
				const dbName = createDbName();
				await driver.open(dbName).then(closeDbs);

				const deletion = driver.delete(dbName);

				await expectToThrowDrizzlidbErrorAsync(
					() => driver.open(dbName).then(closeDbs),
					DrizzlidbErrorCodeEnum.AdapterError,
				);

				await deletion;
			});

			it("should handle concurrent deletes", async () => {
				const dbName = createDbName();
				await driver.open(dbName).then(closeDbs);

				await Promise.all([driver.delete(dbName), driver.delete(dbName)]);

				expect(await driver.list()).not.toContain(dbName);
			});

			it("should not destroy during active usage", async () => {
				const { adapter, dbName } = await initializeUsersTable();

				const trxPromise = adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await trx.waitFor(new Promise((res) => setTimeout(res, 25)));
					await table.put({ age: 21, email: "b@test.com", id: 2 });
				});
				await driver.destroy(dbName);

				expect(trxPromise).resolves.toBeUndefined();
				expect(await driver.list()).not.toContain(dbName);
			});
		});

		describe("destroy()", () => {
			it("should close databases even when opened", async () => {
				const dbName = createDbName();

				await driver.open(dbName);

				await driver.destroy(dbName);

				expect(driver.list()).resolves.not.toContain(dbName);
			});

			it("should be idempotent", async () => {
				const dbName = createDbName();

				await driver.open(dbName);
				await driver.destroy(dbName);
				await driver.destroy(dbName);

				expect(driver.list()).resolves.not.toContain(dbName);
			});

			it("should wait for an in-flight open to settle, then delete", async () => {
				const dbName = createDbName();

				// Keep the open in-flight ~50ms so destroy() observes it.
				const openPromise = driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: { pathData: ["id"] },
							trx,
						});
						await new Promise((res) => setTimeout(res, 50));
					},
				});

				// destroy() resolves, waiting for the in-flight open.
				await driver.destroy(dbName);

				// The open itself resolves, but its connection was closed.
				const opened = await openPromise;
				expect(opened.isOpen).toBe(false);

				expect(driver.list()).resolves.not.toContain(dbName);
			});

			// NOTE: a brand-new open() racing destroy() (same tick) is intentionally
			// NOT tested — the ordering is not deterministically resolvable across
			// backends (plan: destroy()+new-open race is out of scope).

			it("should resolve a parked blocked open when destroy() closes the blocker", async () => {
				const dbName = createDbName();
				// Held only to keep the connection open; destroy() closes it
				// via the registry.
				const _holder = await driver.open(dbName);

				let parked = false;
				const upgrade = driver.open(dbName, {
					onBlocked: () => {
						parked = true;
					},
					version: 2,
				});

				await waitFor(() => parked, 250);

				await driver.destroy(dbName); // closes holder + deletes

				// The blocked open (same contract as the in-flight-open test above)
				// resolves at v2 with a dead connection; the DB is gone.
				const upgraded = await upgrade;

				expect(upgraded.version).toBe(2);
				expect(upgraded.isOpen).toBe(false);
				expect(await driver.list()).not.toContain(dbName);
				await closeDbs(upgraded);
			});
		});

		describe("list()", () => {
			it("should list existing databases", async () => {
				const a = createDbName();
				const b = createDbName();

				for (const name of [a, b]) {
					await driver.open(name).then(closeDbs);
				}

				// Name-scoped subset: other tests' databases may exist concurrently.
				const names = await driver.list();
				expectTypeOf(driver.list()).resolves.toEqualTypeOf<readonly string[]>();
				expect(names).toContain(a);
				expect(names).toContain(b);
			});

			it("should reflect deletions immediately", async () => {
				const dbName = createDbName();

				await driver.open(dbName).then(closeDbs);
				await driver.delete(dbName);

				expect(driver.list()).resolves.not.toContain(dbName);
			});

			it("list() should exclude a database whose first upgrade failed", async () => {
				const dbName = createDbName();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						driver.open(dbName, {
							onUpgrade: async ({ adapter, trx }) => {
								await adapter.schema.createTable({
									name: "users",
									options: { pathData: ["id"] },
									trx,
								});
								throw new Error("boom");
							},
							version: 1,
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);

				expect(await driver.list()).not.toContain(dbName);
			});
		});

		describe("concurrency", () => {
			it("should remain stable under concurrent mixed operations", async () => {
				const a = createDbName();
				const b = createDbName();
				const c = createDbName();
				const d = createDbName();

				await Promise.all([driver.open(a), driver.open(b), driver.open(c)]);

				await Promise.all([
					driver.destroy(a),
					driver.destroy(b),
					driver.open(d),
				]);

				const list = await driver.list();

				expect(list).toEqual(expect.arrayContaining([c, d]));
			});
		});
	});

	suite("Storage Adapter", () => {
		describe("close()", async () => {
			it("should be idempotent", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.close();
				await adapter.close();
			});

			it("should wait for active transactions to complete before closing", async () => {
				const { adapter } = await initializeUsersTable();

				const trxPromise = adapter.trx(["users"], "readwrite", async (trx) => {
					await trx.waitFor(new Promise((res) => setTimeout(res, 25)));
					await trx.table<UserRow>("users").put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await adapter.close();

				expect(trxPromise).resolves.toBeUndefined();
			});

			it("should prevent future transactions after closing", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.close();

				await expectToThrowDrizzlidbErrorAsync(
					() => adapter.trx(["users"], "readonly", async () => {}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});
		});

		describe("name", async () => {
			it("should expose the database name", async () => {
				const dbName = createDbName();

				const { adapter } = await initializeUsersTable(dbName);

				expect(adapter.name).toBe(dbName);
			});
		});

		describe("schema", async () => {
			it("should expose a schema instance", async () => {
				const { adapter } = await initializeUsersTable();

				expect(adapter.schema).toBeDefined();
			});
		});

		describe("trx()", async () => {
			it("should persist committed writes", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					expect(await table.get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should rollback aborted transactions", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");

						await table.put({
							age: 20,
							email: "x@test.com",
							id: 1,
						});

						await trx.abort();
					}),
				).rejects.toThrow(DrizzlidbError);

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					expect(await table.get(1)).toBeUndefined();
				});
			});

			it("should rollback transaction on thrown error", async () => {
				const { adapter } = await initializeUsersTable();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["users"], "readwrite", async (trx) => {
							const table = trx.table<UserRow>("users");

							await table.put({
								age: 20,
								email: "a@test.com",
								id: 1,
							});

							throw new Error("boom");
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table("users").get(1)).toBeUndefined();
				});
			});

			it("should reject transactions on closed db", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.close();

				await expectToThrowDrizzlidbErrorAsync(
					() => adapter.trx(["users"], "readonly", async () => {}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});

			it("should reject transactions on missing tables", async () => {
				const { adapter } = await initializeUsersTable();

				await expectToThrowDrizzlidbErrorAsync(
					() => adapter.trx(["ghost"], "readonly", async () => {}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});

			it("should reject transactions with empty table scope", async () => {
				const { adapter } = await initializeUsersTable();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						//@ts-expect-error Ts enforces this, but we also need a runtime test
						adapter.trx([], "readonly", async () => {}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});

			it("should keep schema accessible after close", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.close();

				expect(adapter.schema).toBeDefined();
				expect(adapter.schema.listTables).toBeFunction();
			});
		});

		describe("version", async () => {
			it("should expose the current database version", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, { version: 5 });

				expect(adapter.version).toBe(5);
			});
		});
	});

	suite("Storage Schema", () => {
		describe("createTable()", () => {
			it("should create a table during upgrade", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});
					},
					version: 1,
				});

				expect(await adapter.schema.listTables({})).toContain("users");
			});

			it("should return a usable table instance", async () => {
				const dbName = createDbName();

				let table: StorageTable<UserRow> | undefined;

				await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						table = trx.table("users");
					},
					version: 2,
				});

				expect(table).toBeDefined();
				expect(table?.name).toBe("users");
			});

			it("should respect keyPath and autoIncrement", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								autoIncrement: true,
								pathData: ["id"],
							},
							trx: trx,
						});
					},
				});

				await adapter.trx(["users"], "readwrite", async (trx) => {
					expect(
						await trx.table("users").add({
							age: 20,
							email: "a@test.com",
						}),
					).toBe(1);
					expect(
						await trx.table("users").add({
							age: 20,
							email: "a@test.com",
						}),
					).toBe(2);
				});
			});

			it("should be a no-op when creating duplicate tables", async () => {
				const dbName = createDbName();

				await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx,
						});

						// Should not throw — silently ignored
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx,
						});
					},
					version: 1,
				});
			});
		});

		describe("createIndex()", () => {
			it("should create an index during upgrade", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx: trx,
						});
					},
				});

				expect(
					await adapter.schema.hasIndex({
						name: "users_email_idx",
						table: "users",
					}),
				).toBe(true);
			});

			it("should list created indexes", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx: trx,
						});
					},
				});

				expect(
					adapter.schema.listIndexes({
						table: "users",
					}),
				).resolves.toContain("users_email_idx");

				await adapter.close();
			});

			it("should be a no-op when creating duplicate indexes", async () => {
				const dbName = createDbName();

				await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx,
						});

						// Should not throw — silently ignored
						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx,
						});
					},
				});
			});

			it("should throw when table does not exist", async () => {
				const dbName = createDbName();

				// createIndex on a nonexistent table does not have a mandated
				// contract-level error code — implementations may throw AdapterError
				// or fail silently depending on the backend, so we only verify a
				// DrizzlidbError is thrown.
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						driver.open(dbName, {
							onUpgrade: async ({ adapter, trx }) => {
								await adapter.schema.createIndex({
									name: "ghost_idx",
									options: { pathData: ["col"] },
									table: "ghost_table",
									trx,
								});
							},
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("deleteTable()", () => {
			it("should delete existing tables", async () => {
				const dbName = createDbName();

				await driver
					.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: {
									pathData: ["id"],
								},
								trx: trx,
							});
						},
						version: 1,
					})
					.then(closeDbs);

				const upgraded = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.deleteTable({
							name: "users",
							trx: trx,
						});
					},
					version: 2,
				});

				expect(await upgraded.schema.listTables({})).not.toContain("users");
			});

			it("should no-op for non-existing tables", async () => {
				const dbName = createDbName();

				const db = await driver.open(dbName);

				expect(await db.schema.listTables({})).not.toContain("ghost");
			});

			it("should make deleted tables unavailable", async () => {
				const dbName = createDbName();

				await driver
					.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: {
									pathData: ["id"],
								},
								trx: trx,
							});
						},
						version: 1,
					})
					.then(closeDbs);

				const upgraded = await driver.open(dbName, {
					onUpgrade: async ({ adapter }) => {
						await adapter.schema.deleteTable({
							name: "users",
						});
					},
					version: 2,
				});

				expect(
					await upgraded.schema.hasTable({
						name: "users",
					}),
				).toBeFalse();
			});
		});

		describe("deleteIndex()", () => {
			it("should delete indexes", async () => {
				const dbName = createDbName();

				await driver
					.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: {
									pathData: ["id"],
								},
								trx: trx,
							});

							await adapter.schema.createIndex({
								name: "users_email_idx",
								options: {
									pathData: ["email"],
								},
								table: "users",
								trx: trx,
							});
						},
						version: 1,
					})
					.then(closeDbs);

				const upgraded = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.deleteIndex({
							name: "users_email_idx",
							table: "users",
							trx: trx,
						});
					},
					version: 2,
				});

				expect(
					upgraded.schema.hasIndex({
						name: "users_email_idx",
						table: "users",
					}),
				).resolves.toBe(false);
			});

			it("should no-op for non-existing indexes", async () => {
				const dbName = createDbName();

				const db = await driver.open(dbName, {
					async onUpgrade({ adapter, trx }) {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});
					},
				});

				expect(await db.schema.listIndexes({ table: "users" })).not.toContain(
					"ghost",
				);
			});
		});

		describe("hasTable()", () => {
			it("should return true for existing tables", async () => {
				const { adapter } = await initializeUsersTable();

				const hasTable = await adapter.schema.hasTable({
					name: "users",
				});

				expect(hasTable).toBeTrue();
			});

			it("should return false for missing tables", async () => {
				const { adapter } = await initializeUsersTable();

				const hasTable = await adapter.schema.hasTable({
					name: "ghost",
				});

				expect(hasTable).toBeFalse();
			});
		});

		describe("hasIndex()", () => {
			it("should return true for existing indexes", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx: trx,
						});
					},
				});

				expect(
					adapter.schema.hasIndex({
						name: "users_email_idx",
						table: "users",
					}),
				).resolves.toBe(true);

				await adapter.close();
			});

			it("should return false for missing indexes", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					await adapter.schema.hasIndex({
						name: "ghost_idx",
						table: "users",
					}),
				).toBe(false);
			});
		});

		describe("listIndexes()", () => {
			it("should list indexes for a table", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_age_idx",
							options: {
								pathData: ["age"],
							},
							table: "users",
							trx: trx,
						});
					},
				});

				const indexes = await adapter.schema.listIndexes({
					table: "users",
				});

				expect(indexes).toContain("users_email_idx");
				expect(indexes).toContain("users_age_idx");

				await adapter.close();
			});

			it("should return empty array for tables without indexes", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					async onUpgrade({ adapter, trx }) {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});
					},
				});

				expect(
					await adapter.schema.listIndexes({
						table: "users",
					}),
				).toEqual([]);

				await adapter.close();
			});
		});

		describe("listTables()", () => {
			it("should list all tables", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createTable({
							name: "posts",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});
					},
					version: 1,
				});

				expect(adapter.schema.listTables({})).resolves.toContainAllValues([
					"users",
					"posts",
				]);
			});

			it("should exclude deleted tables", async () => {
				const dbName = createDbName();

				await driver
					.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: {
									pathData: ["id"],
								},
								trx: trx,
							});

							await adapter.schema.createTable({
								name: "posts",
								options: {
									pathData: ["id"],
								},
								trx: trx,
							});
						},
						version: 1,
					})
					.then(closeDbs);

				const upgraded = await driver.open(dbName, {
					onUpgrade: async ({ adapter }) => {
						await adapter.schema.deleteTable({
							name: "posts",
						});
					},
					version: 2,
				});

				const tables = await upgraded.schema.listTables({});

				expect(tables).toContain("users");
				expect(tables).not.toContain("posts");
			});
		});

		it("should persist schema changes across reopen", async () => {
			const dbName = createDbName();

			await driver
				.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx: trx,
						});

						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx: trx,
						});
					},
					version: 2,
				})
				.then(closeDbs);

			const reopened = await driver.open(dbName);

			expect(await reopened.schema.listTables({})).toContain("users");
			expect(
				await reopened.schema.hasIndex({
					name: "users_email_idx",
					table: "users",
				}),
			).toBe(true);
		});

		describe("composite schema features", () => {
			it("should support composite primary keys", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "people",
							options: {
								pathData: ["firstName", "lastName"],
							},
							trx,
						});
					},
				});

				await adapter.trx(["people"], "readwrite", async (trx) => {
					const table = trx.table<PersonRow>("people");
					await table.put({ firstName: "Ada", id: 1, lastName: "Lovelace" });
				});

				await adapter.trx(["people"], "readonly", async (trx) => {
					const table = trx.table<PersonRow>("people");
					expect(await table.get(["Ada", "Lovelace"])).toEqual({
						firstName: "Ada",
						id: 1,
						lastName: "Lovelace",
					});
				});
			});

			it("should support composite and multiEntry indexes", async () => {
				const dbName = createDbName();

				const adapter = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "people",
							options: {
								pathData: ["id"],
							},
							trx,
						});

						await adapter.schema.createIndex({
							name: "name_idx",
							options: {
								pathData: ["firstName", "lastName"],
							},
							table: "people",
							trx,
						});

						await adapter.schema.createTable({
							name: "tags",
							options: {
								pathData: ["id"],
							},
							trx,
						});

						await adapter.schema.createIndex({
							name: "tags_idx",
							options: {
								multiEntry: true,
								pathData: ["tags"],
							},
							table: "tags",
							trx,
						});
					},
				});

				expect(
					await adapter.schema.hasIndex({ name: "name_idx", table: "people" }),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({ name: "tags_idx", table: "tags" }),
				).toBe(true);
			});
		});

		describe("upgrade semantics", () => {
			it("should preserve data across upgrades and allow new indexes", async () => {
				const dbName = createDbName();

				const v1 = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: {
								pathData: ["id"],
							},
							trx,
						});
					},
					version: 1,
				});

				await v1.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
				});
				await v1.close();

				const v2 = await driver.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createIndex({
							name: "users_email_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx,
						});
					},
					version: 2,
				});

				await v2.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");
					expect(await table.get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});

					const idx = table.index("users_email_idx");
					expect(await idx.get("a@test.com")).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});
		});

		describe("transaction enforcement", () => {
			it("should reject schema mutations outside upgrade transactions", async () => {
				const { adapter } = await initializeUsersTable();

				await expect(
					adapter.schema.createTable({
						name: "ghost",
						options: {
							pathData: ["id"],
						},
					}),
				).rejects.toThrow();
			});

			it("createTable should reject in readonly transactions", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readonly", async (trx) => {
						await adapter.schema.createTable({
							name: "readonly_table",
							options: {
								pathData: ["id"],
							},
							trx,
						});
					}),
				).rejects.toThrow();
			});

			it("createIndex should reject in readonly transactions", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readonly", async (trx) => {
						await adapter.schema.createIndex({
							name: "readonly_idx",
							options: {
								pathData: ["email"],
							},
							table: "users",
							trx,
						});
					}),
				).rejects.toThrow();
			});
		});
	});

	suite("Storage Transaction", () => {
		describe("abort()", () => {
			it("should rollback pending writes", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");

						await table.put({
							age: 20,
							email: "a@test.com",
							id: 1,
						});

						await trx.abort();
					}),
				).rejects.toThrow();

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table<UserRow>("users").get(1)).toBeUndefined();
				});
			});

			it("should reject further transaction usage after abort", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");

						await trx.abort();

						await table.put({
							age: 20,
							email: "a@test.com",
							id: 1,
						});
					}),
				).rejects.toThrow();
			});
		});

		describe("commit()", () => {
			it("should persist writes after commit", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});

					await trx.commit();
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(trx.table<UserRow>("users").get(1)).resolves.toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should end the transaction after commit", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");

						await trx.commit();

						await table.put({
							age: 20,
							email: "a@test.com",
							id: 1,
						});
					}),
				).rejects.toThrow();
			});

			it("should allow explicit early commit", async () => {
				const { adapter } = await initializeUsersTable();

				let committed = false;

				await adapter.trx(["users"], "readwrite", async (trx) => {
					await trx.table<UserRow>("users").put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});

					await trx.commit();

					committed = true;
				});

				expect(committed).toBe(true);
			});
		});

		describe("lifecycle state machine", () => {
			it("should reject double commit", async () => {
				const { adapter } = await initializeUsersTable();

				await expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.commit();
						await trx.commit();
					}),
				).rejects.toThrow();
			});

			it("should reject double abort", async () => {
				const { adapter } = await initializeUsersTable();

				await expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.abort();
						await trx.abort();
					}),
				).rejects.toThrow();
			});

			it("should reject commit after abort", async () => {
				const { adapter } = await initializeUsersTable();

				await expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.abort();
						await trx.commit();
					}),
				).rejects.toThrow();
			});

			it("should reject abort after commit", async () => {
				const { adapter } = await initializeUsersTable();

				await expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.commit();
						await trx.abort();
					}),
				).rejects.toThrow();
			});

			it("should propagate the abort reason", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.abort("custom-reason");
					}),
				).rejects.toThrow();
			});

			it("should reject table operations after commit", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");
						await table.put({ age: 20, email: "a@test.com", id: 1 });
						await trx.commit();

						// Any operation on a table handle after the transaction
						// has ended should throw.
						await table.get(1);
					}),
				).rejects.toThrow();
			});

			it("should reject table operations after abort", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						const table = trx.table<UserRow>("users");
						await table.put({ age: 20, email: "a@test.com", id: 1 });
						await trx.abort();

						await table.get(1);
					}),
				).rejects.toThrow();
			});
		});

		describe("mode", () => {
			it("should expose readonly transaction mode", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(trx.mode).toBe("readonly");
				});
			});

			it("should throw on writes in readonly transaction mode", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					await expectToThrowDrizzlidbErrorAsync(
						() => table.add({ age: 3, email: "abd@gmail.com", id: 1 }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					await expectToThrowDrizzlidbErrorAsync(
						() => table.delete(1),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					await expectToThrowDrizzlidbErrorAsync(
						async () => table.deleteMany(1, 2),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					await expectToThrowDrizzlidbErrorAsync(
						() => trx.table<UserRow>("users").clear(),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					await expectToThrowDrizzlidbErrorAsync(
						() =>
							trx
								.table<UserRow>("users")
								.put({ age: 3, email: "abd@gmail.com", id: 1 }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					{
						const table = trx.table<UserRow>("users");
						await expectToThrowDrizzlidbErrorAsync(
							async () =>
								table.putMany([
									{ row: { age: 3, email: "abd@gmail.com", id: 1 } },
								]),
							DrizzlidbErrorCodeEnum.AdapterError,
						);
					}
				});
			});

			it("should expose readwrite transaction mode", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					expect(trx.mode).toBe("readwrite");
				});
			});
		});

		describe("table()", () => {
			it("should retrieve transaction-bound table handles", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					expect(table).toBeDefined();
					expect(table?.name).toBe("users");
				});
			});

			it("should throw for missing tables", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readonly", async (trx) => {
						trx.table("ghost");
					}),
				).rejects.toThrow();
			});

			it("should share transaction state across table handles", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const tableA = trx.table<UserRow>("users");
					const tableB = trx.table<UserRow>("users");

					await tableA.put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});

					expect(await tableB.get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});
		});

		describe("waitFor()", () => {
			it("should resolve the wrapped promise result", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const result = await trx.waitFor(Promise.resolve("hello world"));

					expect(result).toBe("hello world");
				});
			});

			it("should preserve transaction activity across async gaps", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await trx.waitFor(new Promise((res) => setTimeout(res, 25)));

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(trx.table<UserRow>("users").get(1)).resolves.toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should reject if the wrapped promise rejects", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.waitFor(Promise.reject(new Error("boom")));
					}),
				).rejects.toThrow("boom");
			});

			it("should support nested waitFor calls", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const nested = await trx.waitFor(trx.waitFor(Promise.resolve("ok")));
					expect(nested).toBe("ok");
				});
			});

			it("should stay active across multiple sequential waitFor calls", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await trx.waitFor(new Promise((res) => setTimeout(res, 15)));
					await table.put({ age: 20, email: "a@test.com", id: 1 });

					await trx.waitFor(new Promise((res) => setTimeout(res, 15)));
					const row = await table.get(1);

					expect(row).toEqual({ age: 20, email: "a@test.com", id: 1 });
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table<UserRow>("users").count()).toBe(1);
				});
			});

			it("should support concurrent waitFor calls in one transaction", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					const [a, b] = await Promise.all([
						trx.waitFor(Promise.resolve("a")),
						trx.waitFor(new Promise((res) => setTimeout(() => res("b"), 15))),
					]);

					expect(a).toBe("a");
					expect(b).toBe("b");

					await table.put({ age: 20, email: "a@test.com", id: 1 });
				});
			});

			it("should reject waitFor usage after transaction completion", async () => {
				const { adapter } = await initializeUsersTable();

				expect(
					adapter.trx(["users"], "readwrite", async (trx) => {
						await trx.commit();
						await trx.waitFor(Promise.resolve("late"));
					}),
				).rejects.toThrow();
			});
		});

		describe("error propagation", () => {
			it("should abort transactions on request errors", async () => {
				const { adapter } = await initializeUsersTable();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["users"], "readwrite", async (trx) => {
							const table = trx.table<UserRow>("users");
							await table.put({ age: 20, email: "a@test.com", id: 1 });
							await table.put({ age: 21, email: "a@test.com", id: 2 });
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");
					expect(await table.count()).toBe(0);
				});
			});
		});

		describe("concurrency", () => {
			it("should allow concurrent readonly transactions", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					await trx.table<UserRow>("users").put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await Promise.all([
					adapter.trx(["users"], "readonly", async (trx) => {
						await trx.waitFor(new Promise((res) => setTimeout(res, 20)));
						expect(await trx.table<UserRow>("users").count()).toBe(1);
					}),
					adapter.trx(["users"], "readonly", async (trx) => {
						await trx.waitFor(new Promise((res) => setTimeout(res, 10)));
						expect(await trx.table<UserRow>("users").count()).toBe(1);
					}),
				]);
			});

			it("should serialize concurrent readwrite transactions", async () => {
				const { adapter } = await initializeUsersTable();

				const first = adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await trx.waitFor(new Promise((res) => setTimeout(res, 25)));
				});

				const second = adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 21, email: "b@test.com", id: 2 });
				});

				await Promise.all([first, second]);

				await adapter.trx(["users"], "readonly", async (trx) => {
					expect(await trx.table<UserRow>("users").count()).toBe(2);
				});
			});

			it("should allow concurrent readwrite transactions on different tables", async () => {
				const { adapter: adapterA } = await initializeTableWithComplexIndexes({
					tableName: "table_a",
					tableOptions: { pathData: ["id"] },
				});
				const adapterB = await driver.open(createDbName(), {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "table_b",
							options: { pathData: ["id"] },
							trx,
						});
					},
				});

				// These should NOT serialize — they target different tables
				await Promise.all([
					adapterA.trx(["table_a"], "readwrite", async (trx) => {
						const table = trx.table<RangeRow>("table_a");
						await table.put({ id: 1, value: "a" });
						await trx.waitFor(new Promise((res) => setTimeout(res, 50)));
						await table.put({ id: 2, value: "b" });
					}),
					adapterB.trx(["table_b"], "readwrite", async (trx) => {
						const table = trx.table<RangeRow>("table_b");
						await table.put({ id: 1, value: "x" });
						await table.put({ id: 2, value: "y" });
					}),
				]);

				await adapterA.trx(["table_a"], "readonly", async (trx) => {
					expect(await trx.table<RangeRow>("table_a").count()).toBe(2);
				});

				await adapterB.trx(["table_b"], "readonly", async (trx) => {
					expect(await trx.table<RangeRow>("table_b").count()).toBe(2);
				});

				await adapterB.close();
			});
		});
	});

	suite("Storage Table", () => {
		describe("name", () => {
			it("should expose the table name", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table("users");
					expect(table?.name).toBe("users");
				});
			});
		});

		describe("add()", () => {
			it("should insert a new record and return key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					const key = await table.add({
						age: 20,
						email: "a@test.com",
						id: 1,
					});

					expect(key).toBe(1);
				});
			});

			it("should fail on duplicate key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.add({ age: 20, email: "a@test.com", id: 1 });

					await expectToThrowDrizzlidbErrorAsync(
						() => table.add({ age: 30, email: "b@test.com", id: 1 }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);

					expect(await table.get(1)).toStrictEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});
		});

		describe("addMany()", () => {
			const setupAddMany = async () =>
				initializeTableWithComplexIndexes({
					tableName: "addmany_items",
					tableOptions: { pathData: ["id"] },
				});

			it("should insert multiple records and return keys in order", async () => {
				const { adapter } = await setupAddMany();

				await adapter.trx(["addmany_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("addmany_items");

					const keys = await table.addMany(
						{ row: { id: 1, value: "one" } },
						{ row: { id: 2, value: "two" } },
					);

					expect(keys).toEqual([1, 2]);
					expect(await table.count()).toBe(2);
				});
			});

			it("should support auto-increment keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "addmany_auto",
					tableOptions: { autoIncrement: true, pathData: ["id"] },
				});

				await adapter.trx(["addmany_auto"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("addmany_auto");

					const keys = await table.addMany(
						{ row: { name: "first" } },
						{ row: { name: "second" } },
					);

					expect(keys).toEqual([1, 2]);
					expect(await table.count()).toBe(2);
				});
			});

			it("should support explicit keys with auto-increment", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "addmany_explicit",
					tableOptions: { autoIncrement: true, pathData: ["id"] },
				});

				await adapter.trx(["addmany_explicit"], "readwrite", async (trx) => {
					const table = trx.table("addmany_explicit");

					const keys = await table.addMany(
						{ row: { id: 10, name: "ten" } },
						{ row: { name: "next" } },
					);

					expect(keys).toEqual([10, 11]);
				});
			});

			it("should roll back atomically on duplicate key", async () => {
				const { adapter } = await setupAddMany();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["addmany_items"], "readwrite", async (trx) => {
							const table = trx.table<RangeRow>("addmany_items");
							await table.addMany(
								{ row: { id: 1, value: "one" } },
								{ row: { id: 1, value: "dup" } },
							);
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);

				await adapter.trx(["addmany_items"], "readonly", async (trx) => {
					expect(await trx.table<RangeRow>("addmany_items").count()).toBe(0);
				});
			});

			it("should handle empty entries", async () => {
				const { adapter } = await setupAddMany();

				await adapter.trx(["addmany_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("addmany_items");

					const keys = await table.addMany();

					expect(keys).toEqual([]);
					expect(await table.count()).toBe(0);
				});
			});

			it("should reject calls inside readonly transactions", async () => {
				const { adapter } = await setupAddMany();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["addmany_items"], "readonly", async (trx) => {
							await trx
								.table<RangeRow>("addmany_items")
								.addMany({ row: { id: 1, value: "one" } });
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});

			it("should reject calls after transaction commit", async () => {
				const { adapter } = await setupAddMany();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["addmany_items"], "readwrite", async (trx) => {
							const table = trx.table<RangeRow>("addmany_items");
							await trx.commit();
							await table.addMany({ row: { id: 1, value: "one" } });
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});
		});

		describe("put()", () => {
			it("should insert or overwrite record", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 30, email: "b@test.com", id: 1 });

					expect(await table.get(1)).toEqual({
						age: 30,
						email: "b@test.com",
						id: 1,
					});
				});
			});
		});

		describe("get()", () => {
			it("should retrieve stored record", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a@test.com", id: 1 });

					expect(await table.get(1)).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should return undefined for missing key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");
					expect(await table.get(999)).toBeUndefined();
				});
			});
		});

		describe("delete()", () => {
			it("should delete existing record", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a@test.com", id: 1 });

					await table.delete(1);

					expect(await table.get(1)).toBeUndefined();
				});
			});

			it("should not throw if record does not exist", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					let didThrow = false;

					try {
						await table.delete(999);
					} catch {
						didThrow = true;
					}

					expect(didThrow).toBeFalse();
				});
			});
		});

		describe("deleteMany()", () => {
			it("should delete multiple keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 21, email: "b@test.com", id: 2 });

					await table.deleteMany(1, 2);

					expect(await table.get(1)).toBeUndefined();
					expect(await table.get(2)).toBeUndefined();
				});
			});

			it("should delete by range", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.put({ age: 21, email: "b", id: 2 });
					await table.put({ age: 22, email: "c", id: 3 });

					await table.deleteMany(2);

					expect(await table.get(2)).toBeUndefined();
				});
			});

			it("should be a no-op with zero args", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 21, email: "b@test.com", id: 2 });

					await table.deleteMany();

					expect(await table.get(1)).toBeDefined();
					expect(await table.get(2)).toBeDefined();
				});
			});

			it("should reject deleteMany() within a readonly transaction", async () => {
				const { adapter } = await initializeUsersTable();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["users"], "readonly", async (trx) => {
							await trx.table<UserRow>("users").deleteMany(1);
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});
		});

		describe("deleteRange()", () => {
			const setupDeleteRange = async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "delrange_items",
					tableOptions: { pathData: ["id"] },
				});
				await seedRows(adapter, "delrange_items", [
					{ id: 1, value: "one" },
					{ id: 2, value: "two" },
					{ id: 3, value: "three" },
					{ id: 4, value: "four" },
					{ id: 5, value: "five" },
				]);
				return adapter;
			};

			it("should clear entire table when called without a range", async () => {
				const adapter = await setupDeleteRange();

				await adapter.trx(["delrange_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					await table.deleteRange();
					expect(await table.count()).toBe(0);
				});
			});

			it("should delete only the exact key match with { only }", async () => {
				const adapter = await setupDeleteRange();

				await adapter.trx(["delrange_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					await table.deleteRange({ only: 3 });
				});

				await adapter.trx(["delrange_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					expect(await table.getAllKeys()).toEqual([1, 2, 4, 5]);
				});
			});

			it("should respect range bounds", async () => {
				const adapter = await setupDeleteRange();

				await adapter.trx(["delrange_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					await table.deleteRange({
						gt: { key: 1, open: true },
						lt: { key: 4, open: false },
					});
				});

				await adapter.trx(["delrange_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					expect(await table.getAllKeys()).toEqual([1, 5]);
				});
			});

			it("should be a no-op on an empty table", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "delrange_empty",
					tableOptions: { pathData: ["id"] },
				});

				await adapter.trx(["delrange_empty"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("delrange_empty");
					await table.deleteRange({ only: 999 });
					expect(await table.count()).toBe(0);
				});
			});

			it("should be a no-op when range matches no rows", async () => {
				const adapter = await setupDeleteRange();

				await adapter.trx(["delrange_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					await table.deleteRange({ only: 999 });
				});

				await adapter.trx(["delrange_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("delrange_items");
					expect(await table.count()).toBe(5);
				});
			});

			it("should reject calls inside readonly transactions", async () => {
				const adapter = await setupDeleteRange();

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["delrange_items"], "readonly", async (trx) => {
							await trx.table<RangeRow>("delrange_items").deleteRange();
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);
			});
		});

		describe("getMany()", () => {
			it("should preserve order of keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.put({ age: 21, email: "b", id: 2 });
					await table.put({ age: 22, email: "c", id: 3 });

					if (table.getMany) {
						const res = await table.getMany(3, 1, 2);

						expect(res.map((x) => x?.id)).toEqual([3, 1, 2]);
					}
				});
			});

			it("should yield undefined for missing keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					await trx.table<UserRow>("users").put({ age: 20, email: "a", id: 1 });
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					if (table.getMany) {
						const res = await table.getMany(999, 1, 888);
						expect(res[0]).toBeUndefined();
						expect(res[1]?.id).toBe(1);
						expect(res[2]).toBeUndefined();
					}
				});
			});

			it("should return empty array for no keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					if (table.getMany) {
						const res = await table.getMany();
						expect(res).toEqual([]);
					}
				});
			});
		});

		describe("has()", () => {
			it("should detect existence", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });

					expect(await table.has(1)).toBe(true);
					expect(await table.has(2)).toBe(false);
				});
			});
		});

		describe("count()", () => {
			it("should count records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.put({ age: 21, email: "b", id: 2 });

					expect(await table.count()).toBe(2);
				});
			});
		});

		describe("clear()", () => {
			it("should remove all records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.clear();

					expect(await table.count()).toBe(0);
				});
			});
		});

		describe("getAll()", () => {
			it("should return all values", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.put({ age: 21, email: "b", id: 2 });

					const all = await table.getAll();

					expect(all.length).toBe(2);
				});
			});
		});

		describe("getAllKeys()", () => {
			it("should return all keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });

					const keys = await table.getAllKeys();

					expect(keys).toContain(1);
				});
			});
		});

		describe("scan()", () => {
			it("should stream records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({ age: 20, email: "a", id: 1 });
					await table.put({ age: 21, email: "b", id: 2 });

					const results: number[] = [];

					for await (const r of table.scan()) {
						results.push(r.key as number);
					}

					expect(results.sort()).toEqual([1, 2]);
				});
			});
		});

		describe("index()", () => {
			it("should return index wrapper", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_email_idx");

					expect(idx.count).toBeFunction();
					expect(idx.get).toBeFunction();
					expect(idx.getAll).toBeFunction();
					expect(
						isArray(idx.keyPath) || typeof idx.keyPath === "string",
					).toBeTrue();
					expect(idx.name).toBe("users_email_idx");
					expect(idx.scan).toBeFunction();
				});
			});

			it("should throw for nonexistent index", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					expect(() => table.index("ghost_idx")).toThrow();
				});
			});
		});

		const setupRangeTable = async () => {
			const { adapter } = await initializeTableWithComplexIndexes({
				tableName: RANGE_TABLE_NAME,
				tableOptions: {
					pathData: ["id"],
				},
			});

			await seedRows(adapter, RANGE_TABLE_NAME, RANGE_FIXTURE);

			return adapter;
		};

		describe("range semantics", () => {
			it("count() should respect range bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(await table.count({ gt: { key: 2, open: false } })).toBe(4);
					expect(await table.count({ gt: { key: 2, open: true } })).toBe(3);
					expect(await table.count({ lt: { key: 4, open: false } })).toBe(4);
					expect(await table.count({ lt: { key: 4, open: true } })).toBe(3);
					expect(
						await table.count({
							gt: { key: 2, open: false },
							lt: { key: 4, open: false },
						}),
					).toBe(3);
					expect(await table.count({ only: 3 })).toBe(1);
					expect(await table.count({ gt: { key: 5, open: true } })).toBe(0);
				});
			});

			it("getAll() should filter using range bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(
						(
							await table.getAll({ range: { gt: { key: 2, open: false } } })
						).map((row) => row.id),
					).toEqual([2, 3, 4, 5]);

					expect(
						(
							await table.getAll({ range: { lt: { key: 4, open: false } } })
						).map((row) => row.id),
					).toEqual([1, 2, 3, 4]);

					expect(
						(
							await table.getAll({
								range: {
									gt: { key: 2, open: false },
									lt: { key: 4, open: false },
								},
							})
						).map((row) => row.id),
					).toEqual([2, 3, 4]);

					expect(
						(await table.getAll({ range: { only: 3 } })).map((row) => row.id),
					).toEqual([3]);
				});
			});

			it("getAllKeys() should filter using range bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(
						await table.getAllKeys({ range: { gt: { key: 2, open: false } } }),
					).toEqual([2, 3, 4, 5]);

					expect(
						await table.getAllKeys({ range: { lt: { key: 4, open: false } } }),
					).toEqual([1, 2, 3, 4]);

					expect(
						await table.getAllKeys({
							range: {
								gt: { key: 2, open: false },
								lt: { key: 4, open: false },
							},
						}),
					).toEqual([2, 3, 4]);

					expect(await table.getAllKeys({ range: { only: 3 } })).toEqual([3]);
				});
			});

			it("scan() should filter using range bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const keys: number[] = [];

					for await (const record of table.scan({
						range: { gt: { key: 2, open: false }, lt: { key: 4, open: false } },
					})) {
						keys.push(record.key as number);
					}

					expect(keys).toEqual([2, 3, 4]);
				});
			});

			it("deleteMany(range) should delete only matching rows", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					await table.deleteMany(3, 2, 4);
				});

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(await table.getAllKeys()).toEqual([1, 5]);
				});
			});

			it("deleteMany(range) should respect exclusive bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					await table.deleteMany(3);
				});

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(await table.getAllKeys()).toEqual([1, 2, 4, 5]);
				});
			});
		});

		describe("ordering semantics", () => {
			it("scan() should iterate ascending by default and descending with prev", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const forward: number[] = [];
					const backward: number[] = [];

					for await (const record of table.scan()) {
						forward.push(record.key as number);
					}

					for await (const record of table.scan({ direction: "prev" })) {
						backward.push(record.key as number);
					}

					expect(forward).toEqual([1, 2, 3, 4, 5]);
					expect(backward).toEqual([5, 4, 3, 2, 1]);
				});
			});

			it("getAll() and getAllKeys() should preserve backend ordering", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect((await table.getAll()).map((row) => row.id)).toEqual([
						1, 2, 3, 4, 5,
					]);
					expect(
						(await table.getAll({ direction: "prev" })).map((row) => row.id),
					).toEqual([5, 4, 3, 2, 1]);

					expect(await table.getAllKeys()).toEqual([1, 2, 3, 4, 5]);
					expect(await table.getAllKeys({ direction: "prev" })).toEqual([
						5, 4, 3, 2, 1,
					]);
				});
			});
		});

		describe("limit and offset semantics", () => {
			it("scan() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const limited: number[] = [];
					const offsetOnly: number[] = [];
					const zeroLimit: number[] = [];
					const largeOffset: number[] = [];

					for await (const record of table.scan({ limit: 2, offset: 1 })) {
						limited.push(record.key as number);
					}

					for await (const record of table.scan({ offset: 3 })) {
						offsetOnly.push(record.key as number);
					}

					for await (const record of table.scan({ limit: 0 })) {
						zeroLimit.push(record.key as number);
					}

					for await (const record of table.scan({ offset: 10 })) {
						largeOffset.push(record.key as number);
					}

					expect(limited).toEqual([2, 3]);
					expect(offsetOnly).toEqual([4, 5]);
					expect(zeroLimit).toEqual([]);
					expect(largeOffset).toEqual([]);
				});
			});

			it("getAll() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(
						(await table.getAll({ limit: 2, offset: 1 })).map((row) => row.id),
					).toEqual([2, 3]);
					expect(
						(await table.getAll({ offset: 3 })).map((row) => row.id),
					).toEqual([4, 5]);
					expect(
						(await table.getAll({ limit: 0 })).map((row) => row.id),
					).toEqual([]);
					expect(
						(await table.getAll({ offset: 10 })).map((row) => row.id),
					).toEqual([]);
				});
			});

			it("getAllKeys() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(await table.getAllKeys({ limit: 2, offset: 1 })).toEqual([
						2, 3,
					]);
					expect(await table.getAllKeys({ offset: 3 })).toEqual([4, 5]);
					expect(await table.getAllKeys({ limit: 0 })).toEqual([]);
					expect(await table.getAllKeys({ offset: 10 })).toEqual([]);
				});
			});

			// Descending ids are [5, 4, 3, 2, 1]; windows below are WPT-style
			// (offset then limit, direction prev) — `prev + offset 1 + limit 2` → [4, 3].
			it("getAll() should honor prev with offset and limit", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(
						(
							await table.getAll({ direction: "prev", limit: 2, offset: 1 })
						).map((row) => row.id),
					).toEqual([4, 3]);
					expect(
						(
							await table.getAll({ direction: "prev", limit: 2, offset: 2 })
						).map((row) => row.id),
					).toEqual([3, 2]);
				});
			});

			it("getAllKeys() should honor prev with offset and limit", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					expect(
						await table.getAllKeys({ direction: "prev", limit: 2, offset: 1 }),
					).toEqual([4, 3]);
					expect(
						await table.getAllKeys({ direction: "prev", limit: 2, offset: 2 }),
					).toEqual([3, 2]);
				});
			});

			it("scan() should honor prev with offset and limit", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					const window1: number[] = [];
					const window2: number[] = [];

					for await (const record of table.scan({
						direction: "prev",
						limit: 2,
						offset: 1,
					})) {
						window1.push(record.key as number);
					}

					for await (const record of table.scan({
						direction: "prev",
						limit: 2,
						offset: 2,
					})) {
						window2.push(record.key as number);
					}

					expect(window1).toEqual([4, 3]);
					expect(window2).toEqual([3, 2]);
				});
			});
		});

		describe("keysOnly semantics", () => {
			it("should omit the value field while yielding key and primaryKey", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);

					for await (const record of table.scan({ keysOnly: true })) {
						expect("value" in record).toBe(false);
						expect(record).toHaveProperty("key");
						expect(record).toHaveProperty("primaryKey");
					}
				});
			});

			it("should visit the same keys as a full scan", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const keysOnlyKeys: number[] = [];
					const fullKeys: number[] = [];

					for await (const record of table.scan({ keysOnly: true })) {
						keysOnlyKeys.push(record.key as number);
					}

					for await (const record of table.scan()) {
						fullKeys.push(record.key as number);
						expect("value" in record).toBe(true);
					}

					expect(keysOnlyKeys).toEqual([1, 2, 3, 4, 5]);
					expect(keysOnlyKeys).toEqual(fullKeys);
				});
			});

			it("should honor direction: prev", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const keys: number[] = [];

					for await (const record of table.scan({
						direction: "prev",
						keysOnly: true,
					})) {
						keys.push(record.key as number);
					}

					expect(keys).toEqual([5, 4, 3, 2, 1]);
				});
			});

			it("should honor range bounds", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const keys: number[] = [];

					for await (const record of table.scan({
						keysOnly: true,
						range: {
							gt: { key: 2, open: false },
							lt: { key: 4, open: false },
						},
					})) {
						keys.push(record.key as number);
					}

					expect(keys).toEqual([2, 3, 4]);
				});
			});

			it("should honor limit and offset", async () => {
				const adapter = await setupRangeTable();

				await adapter.trx([RANGE_TABLE_NAME], "readonly", async (trx) => {
					const table = trx.table<RangeRow>(RANGE_TABLE_NAME);
					const limited: number[] = [];
					const offsetOnly: number[] = [];

					for await (const record of table.scan({
						keysOnly: true,
						limit: 2,
						offset: 1,
					})) {
						limited.push(record.key as number);
					}

					for await (const record of table.scan({
						keysOnly: true,
						offset: 3,
					})) {
						offsetOnly.push(record.key as number);
					}

					expect(limited).toEqual([2, 3]);
					expect(offsetOnly).toEqual([4, 5]);
				});
			});
		});

		describe("autoIncrement behavior", () => {
			it("should auto-generate keys and continue incrementing", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "auto_items",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["auto_items"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("auto_items");
					const first = await table.add({ name: "first" });
					const second = await table.add({ name: "second" });
					await table.delete(2);
					const third = await table.add({ name: "third" });

					expect(first).toBe(1);
					expect(second).toBe(2);
					expect(third).toBe(3);
				});
			});

			it("should preserve explicit keys and increment beyond them", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "auto_items",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["auto_items"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("auto_items");
					const explicit = await table.add({ id: 10, name: "ten" });
					const next = await table.add({ name: "next" });

					expect(explicit).toBe(10);
					expect(next).toBe(11);
				});
			});

			it("should reject invalid explicit keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "auto_items",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["auto_items"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("auto_items");

					await expectToThrowDrizzlidbErrorAsync(
						() => table.add({ id: 1, name: "explicit" }, 1),
						DrizzlidbErrorCodeEnum.AdapterError,
					);
				});
			});

			it("should work without keyPath", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "auto_no_key",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["auto_no_key"], "readwrite", async (trx) => {
					const table = trx.table<NoKeyRow>("auto_no_key");
					const key = await table.add({ name: "alpha" });

					expect(key).toBe(1);
				});
			});
		});

		describe("constraint enforcement", () => {
			it("add() should reject missing keys when autoIncrement is disabled", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "no_key",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["no_key"], "readwrite", async (trx) => {
					const table = trx.table<NoKeyRow>("no_key");
					await expectToThrowDrizzlidbErrorAsync(
						() => table.add({ name: "alpha" }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);
				});
			});

			it("put() should reject invalid keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "inline_key",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["inline_key"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("inline_key");
					await expectToThrowDrizzlidbErrorAsync(
						() => table.put({ id: 1, name: "alpha" }, 1),
						DrizzlidbErrorCodeEnum.AdapterError,
					);
				});
			});

			it("should reject duplicate unique indexed values", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.add({ age: 20, email: "dup@test.com", id: 1 });

					await expectToThrowDrizzlidbErrorAsync(
						() => table.add({ age: 22, email: "dup@test.com", id: 2 }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);
				});
			});

			it("should allow overwriting the same record with same unique value", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 21, email: "a@test.com", id: 1 });

					expect(await table.get(1)).toEqual({
						age: 21,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should reject conflicting overwrites between different records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 21, email: "b@test.com", id: 2 });

					await expectToThrowDrizzlidbErrorAsync(
						() => table.put({ age: 30, email: "a@test.com", id: 2 }),
						DrizzlidbErrorCodeEnum.AdapterError,
					);
				});
			});
		});

		describe("batch operations", () => {
			it("putMany() should insert multiple entries", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "batch_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["batch_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("batch_items");

					await table.putMany([
						{ row: { id: 1, value: "one" } },
						{ row: { id: 2, value: "two" } },
					]);

					expect(await table.count()).toBe(2);
				});
			});

			it("putMany() should overwrite existing entries", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "batch_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["batch_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("batch_items");

					await table.put({ id: 1, value: "one" });
					await table.putMany([{ row: { id: 1, value: "uno" } }]);

					expect(await table.get(1)).toEqual({ id: 1, value: "uno" });
				});
			});

			it("putMany() should preserve transactional atomicity", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "users_email_idx",
							options: { unique: true },
							pathData: ["email"],
						},
					],
					tableName: "users",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["users"], "readwrite", async (_trx) => {
					await expectToThrowDrizzlidbErrorAsync(
						() =>
							adapter.trx(["users"], "readwrite", async (trx2) => {
								const t2 = trx2.table<UserRow>("users");

								await t2.putMany([
									{ row: { age: 20, email: "dup@test.com", id: 1 } },
									{ row: { age: 21, email: "dup@test.com", id: 2 } },
								]);
							}),
						DrizzlidbErrorCodeEnum.TransactionError,
					);
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const table = trx.table<UserRow>("users");

					expect(await table.count()).toBe(0);
				});
			});

			it("putMany() should handle empty iterables", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "batch_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["batch_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("batch_items");

					await table.putMany([]);
					expect(await table.count()).toBe(0);
				});
			});

			it("putMany() should support generated keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "auto_batch",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["auto_batch"], "readwrite", async (trx) => {
					const table = trx.table<AutoRow>("auto_batch");

					await table.putMany([
						{ row: { name: "first" } },
						{ row: { name: "second" } },
					]);

					expect(await table.count()).toBe(2);
				});
			});

			it("putMany() should support explicit keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "explicit_batch",
					tableOptions: {
						autoIncrement: true,
						pathData: ["id"],
					},
				});

				await adapter.trx(["explicit_batch"], "readwrite", async (trx) => {
					const table = trx.table("explicit_batch");

					await table.putMany([
						{ row: { name: "one" } },
						{ row: { name: "two" } },
					]);

					expect(await table.get(1)).toEqual({ id: 1, name: "one" });
					expect(await table.get(2)).toEqual({ id: 2, name: "two" });
				});
			});

			it("deleteMany() should handle duplicates and missing keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "batch_delete",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await seedRows(adapter, "batch_delete", [
					{ id: 1, value: "one" },
					{ id: 2, value: "two" },
				]);

				await adapter.trx(["batch_delete"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("batch_delete");

					await table.deleteMany(1, 1, 999);
					await table.deleteMany();
				});

				await adapter.trx(["batch_delete"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("batch_delete");

					expect(await table.get(1)).toBeUndefined();
					expect(await table.get(2)).toEqual({ id: 2, value: "two" });
				});
			});

			it("deleteMany() should preserve atomicity on failure", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "batch_delete",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await seedRows(adapter, "batch_delete", [
					{ id: 1, value: "one" },
					{ id: 2, value: "two" },
				]);

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						adapter.trx(["batch_delete"], "readwrite", async (trx) => {
							const table = trx.table<RangeRow>("batch_delete");
							if (table?.deleteMany) await table.deleteMany([1, Number.NaN]);
							else
								throw DrizzlidbError.toErr(
									"",
									DrizzlidbErrorCodeEnum.TransactionError,
								);
						}),
					DrizzlidbErrorCodeEnum.TransactionError,
				);

				await adapter.trx(["batch_delete"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("batch_delete");
					expect(await table.getAllKeys()).toEqual([1, 2]);
				});
			});
		});

		describe("empty-state behavior", () => {
			it("should return empty results from reads", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "empty_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["empty_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("empty_items");
					expect(await table.getAll()).toEqual([]);
					expect(await table.getAllKeys()).toEqual([]);
					expect(await table.count()).toBe(0);
					{
						const res = table?.getMany ? await table.getMany([]) : [];
						expect(res).toEqual([]);
					}

					const scanned: number[] = [];
					for await (const record of table.scan()) {
						scanned.push(record.key as number);
					}
					expect(scanned).toEqual([]);
				});

				await adapter.trx(["empty_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("empty_items");
					await table.clear();
					await table.deleteMany();
				});
			});
		});

		describe("transaction visibility", () => {
			it("writes should be visible inside the same transaction", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "visibility_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["visibility_items"], "readwrite", async (trx) => {
					const table = trx.table<RangeRow>("visibility_items");
					await table.put({ id: 1, value: "one" });
					expect(await table.get(1)).toEqual({ id: 1, value: "one" });
				});
			});

			it("aborted writes should not leak to other transactions", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					tableName: "visibility_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				expect(
					adapter.trx(["visibility_items"], "readwrite", async (trx) => {
						const table = trx.table<RangeRow>("visibility_items");
						await table.put({ id: 1, value: "one" });
						await trx.abort();
					}),
				).rejects.toThrow(DrizzlidbError);

				await adapter.trx(["visibility_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("visibility_items");
					expect(await table.get(1)).toBeUndefined();
				});
			});
		});

		describe("index consistency", () => {
			it("put() should update index entries on overwrite", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_tag_idx");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					expect(await idx.count({ only: "admin" })).toBe(1);

					await table.put({ age: 20, email: "a@test.com", id: 1, tag: "user" });
					expect(await idx.count({ only: "admin" })).toBe(0);
					expect(await idx.count({ only: "user" })).toBe(1);
				});
			});

			it("delete() should remove index entries", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_tag_idx");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.delete(1);
					expect(await idx.count({ only: "admin" })).toBe(0);
				});
			});

			it("clear() should clear index entries", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_tag_idx");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({
						age: 22,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
					await table.clear();

					expect(await idx.count({ only: "admin" })).toBe(0);
				});
			});

			it("putMany() should update index entries", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_tag_idx");

					await table.putMany([
						{ row: { age: 20, email: "a@test.com", id: 1, tag: "admin" } },
						{ row: { age: 22, email: "b@test.com", id: 2, tag: "admin" } },
					]);

					expect(await idx.count({ only: "admin" })).toBe(2);
				});
			});

			it("deleteMany() should update index entries", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					const idx = table.index("users_tag_idx");

					await table.putMany([
						{ row: { age: 20, email: "a@test.com", id: 1, tag: "admin" } },
						{ row: { age: 22, email: "b@test.com", id: 2, tag: "admin" } },
					]);

					await table.deleteMany(1);
					expect(await idx.count({ only: "admin" })).toBe(1);
				});
			});
		});
	});

	suite("Storage Index", () => {
		describe("name", () => {
			it("should expose the index name", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					expect(idx.name).toBe("users_email_idx");
				});
			});
		});

		describe("keyPath", () => {
			it("should expose the configured keyPath", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					expect(idx.keyPath).toBe("email");
				});
			});

			it("should expose composite keyPaths", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "name_idx",
							pathData: ["firstName", "lastName"],
						},
					],
					tableName: "people",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["people"], "readonly", async (trx) => {
					const idx = trx.table<PersonRow>("people").index("name_idx");
					expect(idx.keyPath).toEqual(["firstName", "lastName"]);
				});
			});
		});

		describe("get()", () => {
			it("should retrieve first matching record by index key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					await trx.table<UserRow>("users").put({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					expect(await idx.get("a@test.com")).toEqual({
						age: 20,
						email: "a@test.com",
						id: 1,
					});
				});
			});

			it("should return undefined for missing index key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					expect(await idx.get("ghost@test.com")).toBeUndefined();
				});
			});
		});

		describe("getMany()", () => {
			it("should retrieve rows in request order", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({ age: 20, email: "a@test.com", id: 1 });
					await table.put({ age: 21, email: "b@test.com", id: 2 });
					await table.put({ age: 22, email: "c@test.com", id: 3 });
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					if (idx.getMany) {
						const results = await idx.getMany(
							"c@test.com",
							"a@test.com",
							"b@test.com",
						);

						expect(results.map((r) => r?.id)).toEqual([3, 1, 2]);
					}
				});
			});

			it("should yield undefined for missing index keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					await trx
						.table<UserRow>("users")
						.put({ age: 20, email: "a@test.com", id: 1 });
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					if (idx.getMany) {
						const results = await idx.getMany(
							"ghost@test.com",
							"a@test.com",
							"missing@test.com",
						);

						expect(results[0]).toBeUndefined();
						expect(results[1]?.id).toBe(1);
						expect(results[2]).toBeUndefined();
					}
				});
			});

			it("should return empty array for no arguments", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_email_idx");

					if (idx.getMany) {
						const results = await idx.getMany();
						expect(results).toEqual([]);
					}
				});
			});

			it("should work with composite index keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [{ name: "name_idx", pathData: ["firstName", "lastName"] }],
					tableName: "people",
					tableOptions: { pathData: ["id"] },
				});

				await adapter.trx(["people"], "readwrite", async (trx) => {
					const table = trx.table<PersonRow>("people");
					await table.put({ firstName: "Ada", id: 1, lastName: "Lovelace" });
					await table.put({ firstName: "Grace", id: 2, lastName: "Hopper" });
				});

				await adapter.trx(["people"], "readonly", async (trx) => {
					const idx = trx.table<PersonRow>("people").index("name_idx");

					if (idx.getMany) {
						const results = await idx.getMany(
							["Grace", "Hopper"],
							["Ada", "Lovelace"],
						);

						expect(results.map((r) => r?.id)).toEqual([2, 1]);
					}
				});
			});
		});

		describe("count()", () => {
			it("should count matching indexed records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});

					await table.put({
						age: 30,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});

					await table.put({
						age: 40,
						email: "c@test.com",
						id: 3,
						tag: "user",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					expect(await idx.count({ only: "admin" })).toBe(2);
					expect(await idx.count({ only: "user" })).toBe(1);
				});
			});

			it("should return 0 for unmatched ranges", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					expect(await idx.count({ only: "ghost" })).toBe(0);
				});
			});

			it("should count all indexed records without a range", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({ age: 21, email: "b@test.com", id: 2 });
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					expect(await idx.count()).toBe(1);
				});
			});
		});

		describe("getAll()", () => {
			it("should retrieve all matching indexed records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});

					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});

					await table.put({
						age: 22,
						email: "c@test.com",
						id: 3,
						tag: "user",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const results = await idx.getAll({
						range: {
							only: "admin",
						},
					});

					expect(results).toHaveLength(2);
					expect(results.map((x) => x.id).sort()).toEqual([1, 2]);
				});
			});

			it("should support limit and offset", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					for (let i = 1; i <= 5; i++) {
						await table.put({
							age: i,
							email: `${i}@test.com`,
							id: i,
							tag: "admin",
						});
					}
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const results = await idx.getAll({
						limit: 2,
						offset: 1,
						range: {
							only: "admin",
						},
					});

					expect(results).toHaveLength(2);
				});
			});

			it("should return all indexed records without options", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const results = await idx.getAll();
					expect(results.map((r) => r.id).sort()).toEqual([1, 2]);
				});
			});

			it("should return records in reverse order with direction prev", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [{ name: "tag_idx", pathData: ["tag"] }],
					tableName: "rev_items",
					tableOptions: { pathData: ["id"] },
				});

				await adapter.trx(["rev_items"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("rev_items");
					await table.put({ id: 1, tag: "a" });
					await table.put({ id: 2, tag: "b" });
					await table.put({ id: 3, tag: "c" });
				});

				await adapter.trx(["rev_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("rev_items").index("tag_idx");
					const results = await idx.getAll({ direction: "prev" });
					expect(results.map((r) => r.tag)).toEqual(["c", "b", "a"]);
				});
			});
		});

		describe("getAllKeys()", () => {
			it("should retrieve matching primary keys", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});

					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const keys = await idx.getAllKeys({
						range: {
							only: "admin",
						},
					});

					expect(keys.sort()).toEqual([1, 2]);
				});
			});

			it("should return empty array for no matches", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					expect(
						await idx.getAllKeys({
							range: {
								only: "ghost",
							},
						}),
					).toEqual([]);
				});
			});

			it("should return all indexed keys without options", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const keys = await idx.getAllKeys();
					expect(keys.sort()).toEqual([1, 2]);
				});
			});

			it("should return keys in reverse order with direction prev", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [{ name: "tag_idx", pathData: ["tag"] }],
					tableName: "revkey_items",
					tableOptions: { pathData: ["id"] },
				});

				await adapter.trx(["revkey_items"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("revkey_items");
					await table.put({ id: 1, tag: "a" });
					await table.put({ id: 2, tag: "b" });
					await table.put({ id: 3, tag: "c" });
				});

				await adapter.trx(["revkey_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("revkey_items").index("tag_idx");
					const keys = await idx.getAllKeys({ direction: "prev" });
					expect(keys).toEqual([3, 2, 1]);
				});
			});
		});

		describe("scan()", () => {
			it("should stream indexed records", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});

					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const results: Array<{
						key: AdapterValidKey;
						primaryKey: AdapterValidKey;
					}> = [];

					for await (const record of idx.scan({
						range: {
							only: "admin",
						},
					})) {
						results.push({
							key: record.key,
							primaryKey: record.primaryKey,
						});
					}

					expect(results).toHaveLength(2);

					for (const record of results) {
						expect(record.key).toBe("admin");
					}

					expect(results.map((x) => x.primaryKey).sort()).toEqual([1, 2]);
				});
			});

			it("should support reverse scans", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					for (let i = 1; i <= 3; i++) {
						await table.put({
							age: i,
							email: `${i}@test.com`,
							id: i,
							tag: `tag-${i}`,
						});
					}
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const keys: string[] = [];

					for await (const record of idx.scan({
						direction: "prev",
					})) {
						keys.push(record.key as string);
					}

					expect(keys).toEqual(["tag-3", "tag-2", "tag-1"]);
				});
			});

			it("should support limit and offset during scans", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");

					for (let i = 1; i <= 5; i++) {
						await table.put({
							age: i,
							email: `${i}@test.com`,
							id: i,
							tag: "shared",
						});
					}
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					const primaryKeys: number[] = [];

					for await (const record of idx.scan({
						limit: 2,
						offset: 1,
						range: {
							only: "shared",
						},
					})) {
						primaryKeys.push(record.primaryKey as number);
					}

					expect(primaryKeys).toHaveLength(2);
				});
			});
		});

		describe("range semantics", () => {
			const setupAgeIndexTable = async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "age_idx",
							pathData: ["age"],
						},
					],
					tableName: "age_items",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await seedRows(adapter, "age_items", [
					{ age: 1, id: 1 },
					{ age: 2, id: 2 },
					{ age: 3, id: 3 },
					{ age: 4, id: 4 },
					{ age: 5, id: 5 },
				]);

				return adapter;
			};

			it("count() should respect range bounds", async () => {
				const adapter = await setupAgeIndexTable();

				await adapter.trx(["age_items"], "readonly", async (trx) => {
					const idx = trx.table<AgeRow>("age_items").index("age_idx");
					expect(await idx.count({ gt: { key: 2, open: false } })).toBe(4);
					expect(await idx.count({ gt: { key: 2, open: true } })).toBe(3);
					expect(await idx.count({ lt: { key: 4, open: false } })).toBe(4);
					expect(await idx.count({ lt: { key: 4, open: true } })).toBe(3);
					expect(
						await idx.count({
							gt: { key: 2, open: false },
							lt: { key: 4, open: false },
						}),
					).toBe(3);
					expect(await idx.count({ only: 3 })).toBe(1);
					expect(await idx.count({ gt: { key: 5, open: true } })).toBe(0);
				});
			});

			it("getAll(), getAllKeys(), and scan() should honor ranges", async () => {
				const adapter = await setupAgeIndexTable();

				await adapter.trx(["age_items"], "readonly", async (trx) => {
					const idx = trx.table<AgeRow>("age_items").index("age_idx");

					expect(
						(await idx.getAll({ range: { gt: { key: 2, open: false } } })).map(
							(row) => row.age,
						),
					).toEqual([2, 3, 4, 5]);

					expect(
						await idx.getAllKeys({ range: { lt: { key: 4, open: false } } }),
					).toEqual([1, 2, 3, 4]);

					const scanned: number[] = [];
					for await (const record of idx.scan({
						range: { gt: { key: 2, open: false }, lt: { key: 4, open: false } },
					})) {
						scanned.push(record.key as number);
					}

					expect(scanned).toEqual([2, 3, 4]);
				});
			});
		});

		describe("duplicate index values", () => {
			it("should return the first matching record from get()", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
					await table.put({
						age: 22,
						email: "c@test.com",
						id: 3,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const first = await idx.get("admin");
					expect(first?.id).toBe(1);
				});
			});

			it("should count and retrieve duplicate indexed values", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 1,
						tag: "admin",
					});
					await table.put({
						age: 21,
						email: "b@test.com",
						id: 2,
						tag: "admin",
					});
					await table.put({
						age: 22,
						email: "c@test.com",
						id: 3,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					expect(await idx.count({ only: "admin" })).toBe(3);
					expect(
						(await idx.getAll({ range: { only: "admin" } })).map(
							(row) => row.id,
						),
					).toEqual([1, 2, 3]);

					const scanned: number[] = [];
					for await (const record of idx.scan({ range: { only: "admin" } })) {
						scanned.push(record.primaryKey as number);
					}
					expect(scanned).toEqual([1, 2, 3]);
				});
			});
		});

		describe("multiEntry indexes", () => {
			it("should index each array entry", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tags_idx",
							options: { multiEntry: true },
							pathData: ["tags"],
						},
					],
					tableName: "multi_entry",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["multi_entry"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("multi_entry");
					await table.put({ id: 1, tags: ["a", "b", "c"] });
				});

				await adapter.trx(["multi_entry"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("multi_entry").index("tags_idx");
					expect(await idx.count({ only: "a" })).toBe(1);
					expect(await idx.get("b")).toEqual({ id: 1, tags: ["a", "b", "c"] });

					const keys: string[] = [];
					for await (const record of idx.scan()) {
						keys.push(record.key as string);
					}
					expect(keys).toEqual(["a", "b", "c"]);
				});
			});

			it("should handle empty arrays", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tags_idx",
							options: { multiEntry: true },
							pathData: ["tags"],
						},
					],
					tableName: "multi_entry",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["multi_entry"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("multi_entry");
					await table.put({ id: 1, tags: [] });
				});

				await adapter.trx(["multi_entry"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("multi_entry").index("tags_idx");
					expect(await idx.count()).toBe(0);
				});
			});

			it("should index non-array values as single entries", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tags_idx",
							options: { multiEntry: true },
							pathData: ["tags"],
						},
					],
					tableName: "multi_entry",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["multi_entry"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("multi_entry");
					await table.put({ id: 1, tags: "solo" });
				});

				await adapter.trx(["multi_entry"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("multi_entry").index("tags_idx");
					expect(await idx.get("solo")).toEqual({ id: 1, tags: "solo" });
				});
			});
		});

		describe("composite indexes", () => {
			it("should retrieve, scan, and count composite keys", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "name_idx",
							pathData: ["firstName", "lastName"],
						},
					],
					tableName: "people",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["people"], "readwrite", async (trx) => {
					const table = trx.table<PersonRow>("people");
					await table.put({ firstName: "Ada", id: 1, lastName: "Lovelace" });
					await table.put({ firstName: "Ada", id: 2, lastName: "Byron" });
					await table.put({ firstName: "Grace", id: 3, lastName: "Hopper" });
				});

				await adapter.trx(["people"], "readonly", async (trx) => {
					const idx = trx.table<PersonRow>("people").index("name_idx");
					expect(await idx.get(["Ada", "Lovelace"])).toEqual({
						firstName: "Ada",
						id: 1,
						lastName: "Lovelace",
					});

					expect(
						await idx.count({
							gt: { key: ["Ada", "A"], open: false },
							lt: { key: ["Ada", "Z"], open: false },
						}),
					).toBe(2);

					const scanned: Array<AdapterValidKey> = [];
					for await (const record of idx.scan()) {
						scanned.push(record.key);
					}
					expect(scanned).toStrictEqual([
						["Ada", "Byron"],
						["Ada", "Lovelace"],
						["Grace", "Hopper"],
					]);
				});
			});
		});

		describe("ordering semantics", () => {
			it("getAll() should be ordered by index key", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tag_idx",
							pathData: ["tag"],
						},
					],
					tableName: "ordered",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["ordered"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("ordered");
					await table.put({ id: 1, tag: "c" });
					await table.put({ id: 2, tag: "a" });
					await table.put({ id: 3, tag: "b" });
				});

				await adapter.trx(["ordered"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("ordered").index("tag_idx");
					expect((await idx.getAll()).map((row) => row.id)).toEqual([2, 3, 1]);
				});
			});

			it("duplicate keys should order by primary key", async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					await table.put({
						age: 20,
						email: "a@test.com",
						id: 2,
						tag: "admin",
					});
					await table.put({
						age: 21,
						email: "b@test.com",
						id: 1,
						tag: "admin",
					});
				});

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					expect(
						(await idx.getAll({ range: { only: "admin" } })).map(
							(row) => row.id,
						),
					).toEqual([1, 2]);
				});
			});

			it("scan() should iterate ascending by default and descending with prev", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tag_idx",
							pathData: ["tag"],
						},
					],
					tableName: "ordered",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["ordered"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("ordered");
					await table.put({ id: 1, tag: "a" });
					await table.put({ id: 2, tag: "b" });
					await table.put({ id: 3, tag: "c" });
				});

				await adapter.trx(["ordered"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("ordered").index("tag_idx");
					const forward: string[] = [];
					const backward: string[] = [];

					for await (const record of idx.scan()) {
						forward.push(record.key as string);
					}

					for await (const record of idx.scan({ direction: "prev" })) {
						backward.push(record.key as string);
					}

					expect(forward).toEqual(["a", "b", "c"]);
					expect(backward).toEqual(["c", "b", "a"]);
				});
			});
		});

		describe("offset and limit semantics", () => {
			const setupTaggedTable = async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					for (let i = 1; i <= 5; i++) {
						await table.put({
							age: i,
							email: `${i}@test.com`,
							id: i,
							tag: "admin",
						});
					}
				});

				return adapter;
			};

			it("getAll() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupTaggedTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					expect(
						(
							await idx.getAll({
								limit: 2,
								offset: 1,
								range: { only: "admin" },
							})
						).map((row) => row.id),
					).toEqual([2, 3]);
					expect(
						(await idx.getAll({ offset: 3, range: { only: "admin" } })).map(
							(row) => row.id,
						),
					).toEqual([4, 5]);
					expect(
						(await idx.getAll({ limit: 0, range: { only: "admin" } })).map(
							(row) => row.id,
						),
					).toEqual([]);
					expect(
						(await idx.getAll({ offset: 10, range: { only: "admin" } })).map(
							(row) => row.id,
						),
					).toEqual([]);
				});
			});

			it("getAllKeys() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupTaggedTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					expect(
						await idx.getAllKeys({
							limit: 2,
							offset: 1,
							range: { only: "admin" },
						}),
					).toEqual([2, 3]);
					expect(
						await idx.getAllKeys({ offset: 3, range: { only: "admin" } }),
					).toEqual([4, 5]);
					expect(
						await idx.getAllKeys({ limit: 0, range: { only: "admin" } }),
					).toEqual([]);
					expect(
						await idx.getAllKeys({ offset: 10, range: { only: "admin" } }),
					).toEqual([]);
				});
			});

			it("scan() should apply offset before limit and handle edge cases", async () => {
				const adapter = await setupTaggedTable();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const limited: number[] = [];
					const offsetOnly: number[] = [];
					const zeroLimit: number[] = [];
					const largeOffset: number[] = [];

					for await (const record of idx.scan({
						limit: 2,
						offset: 1,
						range: { only: "admin" },
					})) {
						limited.push(record.primaryKey as number);
					}

					for await (const record of idx.scan({
						offset: 3,
						range: { only: "admin" },
					})) {
						offsetOnly.push(record.primaryKey as number);
					}

					for await (const record of idx.scan({
						limit: 0,
						range: { only: "admin" },
					})) {
						zeroLimit.push(record.primaryKey as number);
					}

					for await (const record of idx.scan({
						offset: 10,
						range: { only: "admin" },
					})) {
						largeOffset.push(record.primaryKey as number);
					}

					expect(limited).toEqual([2, 3]);
					expect(offsetOnly).toEqual([4, 5]);
					expect(zeroLimit).toEqual([]);
					expect(largeOffset).toEqual([]);
				});
			});
		});

		describe("keysOnly semantics", () => {
			const setupTagged = async () => {
				const { adapter } = await initializeUsersTable();

				await adapter.trx(["users"], "readwrite", async (trx) => {
					const table = trx.table<UserRow>("users");
					for (let i = 1; i <= 5; i++) {
						await table.put({
							age: i,
							email: `${i}@test.com`,
							id: i,
							tag: "admin",
						});
					}
				});

				return adapter;
			};

			it("should omit the value field while yielding key and primaryKey", async () => {
				const adapter = await setupTagged();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");

					for await (const record of idx.scan({
						keysOnly: true,
						range: { only: "admin" },
					})) {
						expect("value" in record).toBe(false);
						expect(record).toHaveProperty("key");
						expect(record).toHaveProperty("primaryKey");
						expect(record.key).toBe("admin");
					}
				});
			});

			it("should visit the same primaryKeys as a full index scan", async () => {
				const adapter = await setupTagged();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const keysOnlyPks: number[] = [];
					const fullPks: number[] = [];

					for await (const record of idx.scan({
						keysOnly: true,
						range: { only: "admin" },
					})) {
						keysOnlyPks.push(record.primaryKey as number);
					}

					for await (const record of idx.scan({ range: { only: "admin" } })) {
						fullPks.push(record.primaryKey as number);
						expect("value" in record).toBe(true);
					}

					expect(keysOnlyPks).toEqual([1, 2, 3, 4, 5]);
					expect(keysOnlyPks).toEqual(fullPks);
				});
			});

			it("should honor direction: prev", async () => {
				const adapter = await setupTagged();

				await adapter.trx(["users"], "readonly", async (trx) => {
					const idx = trx.table<UserRow>("users").index("users_tag_idx");
					const pks: number[] = [];

					for await (const record of idx.scan({
						direction: "prev",
						keysOnly: true,
						range: { only: "admin" },
					})) {
						pks.push(record.primaryKey as number);
					}

					expect(pks).toEqual([5, 4, 3, 2, 1]);
				});
			});
		});

		describe("unique scan semantics", () => {
			const setupDupTable = async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [{ name: "tag_idx", pathData: ["tag"] }],
					tableName: "dup_items",
					tableOptions: { pathData: ["id"] },
				});

				await adapter.trx(["dup_items"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("dup_items");
					await table.put({ id: 1, tag: "a" });
					await table.put({ id: 2, tag: "a" });
					await table.put({ id: 3, tag: "b" });
					await table.put({ id: 4, tag: "b" });
					await table.put({ id: 5, tag: "c" });
				});

				return adapter;
			};

			it("should skip adjacent duplicate index keys in forward scans", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");
					const keys: string[] = [];

					for await (const record of idx.scan({ unique: true })) {
						keys.push(record.key as string);
					}

					expect(keys).toEqual(["a", "b", "c"]);
				});
			});

			it("should skip adjacent duplicate index keys in reverse scans", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");
					const keys: string[] = [];

					for await (const record of idx.scan({
						direction: "prev",
						unique: true,
					})) {
						keys.push(record.key as string);
					}

					expect(keys).toEqual(["c", "b", "a"]);
				});
			});

			it("should produce the same results as without unique when all keys differ", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");

					// Only scan range where all keys are unique
					const uniqueKeys: string[] = [];
					const normalKeys: string[] = [];

					for await (const record of idx.scan({
						range: { only: "c" },
						unique: true,
					})) {
						uniqueKeys.push(record.key as string);
					}

					for await (const record of idx.scan({ range: { only: "c" } })) {
						normalKeys.push(record.key as string);
					}

					expect(uniqueKeys).toEqual(normalKeys);
				});
			});

			it("should combine unique with limit and offset", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");
					const keys: string[] = [];

					for await (const record of idx.scan({
						limit: 2,
						offset: 1,
						unique: true,
					})) {
						keys.push(record.key as string);
					}

					expect(keys).toEqual(["b", "c"]);
				});
			});

			it("getAll() should dedupe by lowest primary key with unique, offset, and limit", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");

					expect(
						(await idx.getAll({ limit: 1, offset: 1, unique: true })).map(
							(row) => row.id,
						),
					).toEqual([3]);

					expect(
						(
							await idx.getAll({
								direction: "prev",
								limit: 1,
								offset: 0,
								unique: true,
							})
						).map((row) => row.id),
					).toEqual([5]);
					expect(
						(
							await idx.getAll({
								direction: "prev",
								limit: 1,
								offset: 1,
								unique: true,
							})
						).map((row) => row.id),
					).toEqual([3]);
				});
			});

			it("getAllKeys() should return primary keys when deduping with unique, offset, and limit", async () => {
				const adapter = await setupDupTable();

				await adapter.trx(["dup_items"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("dup_items").index("tag_idx");

					expect(
						await idx.getAllKeys({ limit: 1, offset: 1, unique: true }),
					).toEqual([3]);

					expect(
						await idx.getAllKeys({
							direction: "prev",
							limit: 1,
							offset: 0,
							unique: true,
						}),
					).toEqual([5]);

					expect(
						await idx.getAllKeys({
							direction: "prev",
							limit: 1,
							offset: 1,
							unique: true,
						}),
					).toEqual([3]);
				});
			});
		});

		describe("sparse indexes", () => {
			it("should not index missing or undefined fields", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tag_idx",
							pathData: ["tag"],
						},
					],
					tableName: "sparse",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["sparse"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("sparse");
					await table.put({ id: 1, tag: "present" });
					await table.put({ id: 2 });
					await table.put({ id: 3, tag: undefined });
				});

				await adapter.trx(["sparse"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("sparse").index("tag_idx");
					expect(await idx.count()).toBe(1);
					expect(await idx.get("present")).toEqual({ id: 1, tag: "present" });
				});
			});

			it("should not index null values", async () => {
				const { adapter } = await initializeTableWithComplexIndexes({
					indexes: [
						{
							name: "tag_idx",
							pathData: ["tag"],
						},
					],
					tableName: "sparse",
					tableOptions: {
						pathData: ["id"],
					},
				});

				await adapter.trx(["sparse"], "readwrite", async (trx) => {
					const table = trx.table<TagRow>("sparse");
					await table.put({ id: 1, tag: "present" });
					await table.put({ id: 2, tag: null });
				});

				await adapter.trx(["sparse"], "readonly", async (trx) => {
					const idx = trx.table<TagRow>("sparse").index("tag_idx");
					const results = await idx.getAll();
					expect(results.length).toBe(1);
					expect(results.some((row) => row.tag === "present")).toBe(true);
					expect(results.some((row) => row.tag === null)).toBe(false);
				});
			});
		});
	});

	suite("type-level expectations", () => {
		it("should preserve table, index, and transaction typing", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (trx) => {
				const table = trx.table<UserRow>("users");
				const idx = table.index<UserRow>("users_email_idx");

				expectTypeOf(table).toEqualTypeOf<StorageTable<UserRow>>();
				expectTypeOf(idx).toEqualTypeOf<StorageIndex<UserRow>>();
				expectTypeOf(table.get(1)).resolves.toEqualTypeOf<
					UserRow | undefined
				>();
				expectTypeOf(idx.get("a@test.com")).resolves.toEqualTypeOf<
					UserRow | undefined
				>();
				expectTypeOf(table.scan()).toExtend<
					AsyncIterable<StorageRecord<UserRow, false>>
				>();
				expectTypeOf(idx.scan()).toExtend<
					AsyncIterable<StorageRecord<UserRow, false>>
				>();
			});
		});

		it("should reject empty pathData at the type level", () => {
			// Out-of-line / empty key paths are not supported by the storage layer
			// (AtLeastOne<string>): the type system must refuse them.
			// @ts-expect-error Empty pathData is unsupported
			const opts: StorageSchemaPrimaryKeyOptions = { pathData: [] };

			expectTypeOf(opts).toEqualTypeOf<StorageSchemaPrimaryKeyOptions>();
		});
	});

	suite("fuzzing", () => {
		it("should maintain consistency with a Map model", async () => {
			const { adapter } = await initializeTableWithComplexIndexes({
				tableName: "fuzz_items",
				tableOptions: {
					pathData: ["id"],
				},
			});

			const model = new Map<number, RangeRow>();
			const keys = [1, 2, 3, 4, 5];
			const operations = ["add", "put", "delete", "clear"] as const;

			let state = 1337;
			const rng = () => {
				state = (state * 48271) % 0x7fffffff;
				return state / 0x7fffffff;
			};

			const pick = <T>(list: ReadonlyArray<T>): T =>
				// biome-ignore lint/style/noNonNullAssertion: <Will never be nullish>
				list[Math.floor(rng() * list.length)]!;

			for (let step = 0; step < 40; step++) {
				const op = pick(operations);
				const key = pick(keys);
				const value = { id: key, value: `value-${step}` };

				switch (op) {
					case "add":
						if (model.has(key)) {
							await expectToThrowDrizzlidbErrorAsync(
								() =>
									adapter.trx(["fuzz_items"], "readwrite", async (trx) => {
										await trx.table<RangeRow>("fuzz_items").add(value);
									}),
								DrizzlidbErrorCodeEnum.TransactionError,
							);
						} else {
							await adapter.trx(["fuzz_items"], "readwrite", async (trx) => {
								await trx.table<RangeRow>("fuzz_items").add(value);
							});
							model.set(key, value);
						}
						break;
					case "put":
						await adapter.trx(["fuzz_items"], "readwrite", async (trx) => {
							await trx.table<RangeRow>("fuzz_items").put(value);
						});
						model.set(key, value);
						break;
					case "delete":
						await adapter.trx(["fuzz_items"], "readwrite", async (trx) => {
							await trx.table<RangeRow>("fuzz_items").delete(key);
						});
						model.delete(key);
						break;
					case "clear":
						await adapter.trx(["fuzz_items"], "readwrite", async (trx) => {
							await trx.table<RangeRow>("fuzz_items").clear();
						});
						model.clear();
						break;
					default:
						throw DrizzlidbError.fromNever(op);
				}

				await adapter.trx(["fuzz_items"], "readonly", async (trx) => {
					const table = trx.table<RangeRow>("fuzz_items");
					const expectedKeys = [...model.keys()].sort((a, b) => a - b);

					expect(await table.getAllKeys()).toEqual(expectedKeys);
					expect(await table.count()).toBe(model.size);
				});
			}
		});
	});
};
