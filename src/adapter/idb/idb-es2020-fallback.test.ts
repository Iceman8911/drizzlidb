import { beforeEach, describe, expect, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { runAdapterTests } from "../base/test";
import { IdbStorageDriver } from "./storage-driver";
import "fake-indexeddb/auto";

const store: Record<string, string> = {};
globalThis.localStorage = {
	clear: () => {
		for (const key of Object.keys(store)) delete store[key];
	},
	getItem: (key: string) => store[key] ?? null,
	key: (index: number) => Object.keys(store)[index] ?? null,
	get length() {
		return Object.keys(store).length;
	},
	removeItem: (key: string) => {
		delete store[key];
	},
	setItem: (key: string, value: string) => {
		store[key] = value;
	},
} as Storage;

// Run the full shared contract against a fallback-forced driver so the
// fallback code paths are exercised by the same suite as the native ones.
runAdapterTests({
	driver: new IdbStorageDriver({ forceFallback_: true }),
});

describe("ES2020 fallback", () => {
	let driver: IdbStorageDriver;

	beforeEach(async () => {
		localStorage.clear();

		driver = new IdbStorageDriver({ forceFallback_: true });

		// If a prior test failed mid-`destroy()`, the registry may name
		// databases that still exist; wipe them both from the registry and the
		// underlying engine.
		const names = await driver.list();
		await Promise.all(names.map((name) => driver.destroy(name)));

		// `destroy()` falls back to `deleteDb(...).then(forgetDb)` — when the
		// deletion is blocked, the registry entry is left behind, so drop any
		// leftovers directly instead of via the driver.
		localStorage.clear();
	});

	const createDbName = () =>
		`-fallback-test-${Math.random().toString(36).slice(2)}`;

	const openWithUsersTable = async (dbName: string, version = 1) =>
		driver.open(dbName, {
			onUpgrade: async ({ adapter, trx }) => {
				await adapter.schema.createTable({
					name: "users",
					options: { pathData: ["id"] },
					trx,
				});
			},
			version,
		});

	it("should open a brand-new database", async () => {
		const db = await openWithUsersTable(createDbName());

		expect(db.version).toBe(1);

		await db.close();
	});

	it("should actually delete the underlying database", async () => {
		// `destroy()` closes the connection first, then falls back to `delete()`.
		const dbName = createDbName();
		const db = await openWithUsersTable(dbName);

		await db.trx(["users"], "readwrite", async (trx) => {
			await trx.table("users").add({ id: 1 });
		});

		await driver.destroy(dbName);

		expect(await driver.list()).not.toContain(dbName);

		// Reopening must recreate the database from scratch.
		await openWithUsersTable(dbName);
		await driver.destroy(dbName);
	});

	it("should not misreport versions for concurrent brand-new opens", async () => {
		const dbName = createDbName();

		// Both opens must resolve at version 1: the probe serialization makes
		// the second open see the first one's resolving probe instead of a
		// phantom v1, so the real upgrade runs (and the store is usable).
		const [first, second] = await Promise.all([
			openWithUsersTable(dbName),
			openWithUsersTable(dbName),
		]);

		expect(first.version).toBe(1);
		expect(second.version).toBe(1);

		await first.trx(["users"], "readwrite", async (trx) => {
			await trx.table("users").add({ id: 1 });
		});
		await second.trx(["users"], "readonly", async (trx) => {
			expect(await trx.table("users").get(1)).toEqual({ id: 1 });
		});

		await Promise.all([first.close(), second.close()]);
	});

	it("should reject a blocked deletion", async () => {
		const dbName = createDbName();
		const db = await openWithUsersTable(dbName);

		await expectToThrowDrizzlidbErrorAsync(
			() => driver.delete(dbName),
			DrizzlidbErrorCodeEnum.AdapterError,
		);

		await db.close();
	});
});
