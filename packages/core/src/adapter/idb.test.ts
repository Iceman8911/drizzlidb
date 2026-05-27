import "fake-indexeddb/auto";
import { describe, expect, it } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbErrorAsync } from "../shared/test";
import type { GenericObject } from "../shared/types/util";
import type { StorageRecord, StorageSchema, StorageTable } from "./base";
import { IdbStorageDriver } from "./idb";

type UserRow = {
	age: number;
	email: string;
	id?: number;
	tag?: string;
};

const usedDbNames = new Set<string>();

const createDbName = () => `idb-adapter-test-${crypto.randomUUID()}`;

const createDriver = (factory: IDBFactory = indexedDB) =>
	new IdbStorageDriver(factory);

const rawTransaction = IDBDatabase.prototype.transaction;

// fake-indexeddb can mis-handle transaction options; normalize to the stable 2-arg form.
IDBDatabase.prototype.transaction = function (
	storeNames: string | string[],
	mode?: IDBTransactionMode,
) {
	return rawTransaction.call(this, storeNames, mode);
};

const ensureUsersSchema = async (dbName = createDbName()) => {
	usedDbNames.add(dbName);

	const driver = createDriver();
	const adapter = await driver.open(dbName, {
		upgrade: async ({ adapter, tx: trx }) => {
			const schema = adapter.schema;

			const existing = await schema.getTable<UserRow>({ name: "users", trx });

			if (!existing) {
				await schema.createTable<UserRow>({
					name: "users",
					options: { autoIncrement: true, keyPath: "id" },
					trx,
				});
			}

			if (
				!(await schema.hasIndex({
					name: "users_email_idx",
					table: "users",
					trx,
				}))
			) {
				await schema.createIndex({
					keyPath: "email",
					name: "users_email_idx",
					options: { unique: true },
					table: "users",
					trx,
				});
			}

			if (
				!(await schema.hasIndex({
					name: "users_tag_idx",
					table: "users",
					trx,
				}))
			) {
				await schema.createIndex({
					keyPath: "tag",
					name: "users_tag_idx",
					table: "users",
					trx,
				});
			}
		},
		version: 2,
	});

	return { adapter, dbName, driver };
};

const collect = async <T extends GenericObject>(
	iterable: AsyncIterable<StorageRecord<T>>,
): Promise<Array<StorageRecord<T>>> => {
	const out: Array<StorageRecord<T>> = [];

	for await (const record of iterable) out.push(record);

	return out;
};

describe("IdbStorageDriver", () => {
	it("handles CRUD, scans, ranges, offsets, and index semantics", async () => {
		const { adapter } = await ensureUsersSchema();
		const table = await adapter.schema.getTable<UserRow>({ name: "users" });

		expect(table).not.toBeNull();
		if (!table) return;

		const firstId = await table.put({
			age: 20,
			email: "u1@example.com",
			tag: "group-a",
		});
		const secondId = await table.put({
			age: 21,
			email: "u2@example.com",
			tag: "group-a",
		});
		const thirdId = await table.put({
			age: 22,
			email: "u3@example.com",
			tag: "group-b",
		});
		const fourthId = await table.put({
			age: 23,
			email: "u4@example.com",
			tag: "group-c",
		});
		const fifthId = await table.put({
			age: 24,
			email: "u5@example.com",
			tag: undefined,
		});

		expect([firstId, secondId, thirdId, fourthId, fifthId]).toEqual([
			1, 2, 3, 4, 5,
		]);

		expect(await table.count()).toBe(5);
		expect(await table.has(2)).toBe(true);
		expect(await table.has(999)).toBe(false);

		expect(await table.get(3)).toEqual({
			age: 22,
			email: "u3@example.com",
			id: 3,
			tag: "group-b",
		});
		expect(await table.getMany([2, 4, 999])).toEqual([
			{ age: 21, email: "u2@example.com", id: 2, tag: "group-a" },
			{ age: 23, email: "u4@example.com", id: 4, tag: "group-c" },
			undefined,
		]);

		const rangedScan = await collect(
			table.scan({
				range: {
					gt: { key: 1, open: true },
					lt: { key: 5, open: true },
				},
			}),
		);
		expect(rangedScan.map((x) => x.key)).toEqual([2, 3, 4]);

		const tagIndex = table.index<UserRow>("users_tag_idx");
		expect(await tagIndex.count()).toBe(4);
		expect(await tagIndex.get("group-a")).toEqual({
			age: 20,
			email: "u1@example.com",
			id: 1,
			tag: "group-a",
		});

		const uniqueTagScan = await collect(tagIndex.scan({ unique: true }));
		expect(uniqueTagScan.map((entry) => entry.key).filter(Boolean)).toEqual([
			"group-a",
			"group-b",
			"group-c",
		]);

		const reverseScan = await collect(
			table.scan({ direction: "prev", limit: 3, offset: 1 }),
		);
		expect(reverseScan.map((x) => x.primaryKey)).toEqual([4, 3, 2]);

		await table.deleteMany([secondId, thirdId, fourthId]);
		expect(
			(await collect(table.scan({ direction: "next" }))).map((x) => x.key),
		).toEqual([1, 5]);

		await table.deleteMany([firstId, fifthId]);
		expect(await table.count()).toBe(0);

		await table.putMany([
			{ value: { age: 30, email: "a@example.com", tag: "z" } },
			{ value: { age: 31, email: "b@example.com", tag: "z" } },
		]);
		expect(await table.count()).toBe(2);

		await table.clear();
		expect(await table.count()).toBe(0);

		await adapter.close();
	});

	it("maps add() key edge-cases to constraint errors", async () => {
		const dbName = createDbName();
		usedDbNames.add(dbName);

		const driver = createDriver();
		const adapter = await driver.open(dbName, {
			upgrade: async ({ adapter, tx: trx }) => {
				const schema = adapter.schema as StorageSchema;
				await schema.createTable<{ value: string }>({
					name: "strict_keys",
					trx,
				});
			},
			version: 2,
		});

		const strictTable = await adapter.schema.getTable<{ value: string }>({
			name: "strict_keys",
		});
		expect(strictTable).not.toBeNull();
		if (!strictTable) return;

		let badKeyErr: unknown;
		try {
			await strictTable.add({ value: "x" });
		} catch (e) {
			badKeyErr = e;
		}
		expect(badKeyErr).toBeInstanceOf(DOMException);
		expect((badKeyErr as DOMException).name).toBe("DataError");

		await strictTable.add({ value: "exists" }, 7);

		await expectToThrowDrizzlidbErrorAsync(
			() => strictTable.add({ value: "exists-2" }, 7),
			DrizzlidbErrorCodeEnum.ConstraintViolation,
		);

		await adapter.close();
	});

	it("supports schema introspection and deletion lifecycle", async () => {
		const { adapter } = await ensureUsersSchema();
		const schema = adapter.schema;

		expect(await schema.listTables({})).toEqual(["users"]);
		expect(await schema.listIndexes({ table: "users" })).toEqual([
			"users_email_idx",
			"users_tag_idx",
		]);
		expect(
			await schema.getTable<UserRow>({ name: "missing_table" }),
		).toBeNull();

		await schema.deleteIndex({ name: "users_tag_idx", table: "users" });
		expect(
			await schema.hasIndex({ name: "users_tag_idx", table: "users" }),
		).toBe(false);

		await schema.deleteTable({ name: "users" });
		expect(await schema.getTable<UserRow>({ name: "users" })).toBeNull();

		await adapter.close();
	});

	it("rejects invalid and downgraded versions", async () => {
		const driver = createDriver();

		let invalidVersionErr: unknown;
		try {
			await driver.open(createDbName(), { version: 0 });
		} catch (e) {
			invalidVersionErr = e;
		}
		expect(invalidVersionErr).toBeInstanceOf(DrizzlidbError);
		if (invalidVersionErr instanceof DrizzlidbError) {
			expect([
				DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
				DrizzlidbErrorCodeEnum.InternalError,
			]).toContain(invalidVersionErr.name);
		}

		const dbName = createDbName();
		usedDbNames.add(dbName);
		const first = await driver.open(dbName, { version: 3 });
		await first.close();

		let downgradeErr: unknown;
		try {
			await driver.open(dbName, { version: 2 });
		} catch (e) {
			downgradeErr = e;
		}
		expect(downgradeErr).toBeInstanceOf(DrizzlidbError);
		if (downgradeErr instanceof DrizzlidbError) {
			expect([
				DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
				DrizzlidbErrorCodeEnum.InternalError,
			]).toContain(downgradeErr.name);
		}
	});

	it("wraps upgrade callback failures", async () => {
		const driver = createDriver();
		const dbName = createDbName();
		usedDbNames.add(dbName);

		const seeded = await driver.open(dbName, { version: 1 });
		await seeded.close();

		await expectToThrowDrizzlidbErrorAsync(
			() =>
				driver.open(dbName, {
					upgrade: async () => {
						throw new Error("upgrade exploded");
					},
					version: 2,
				}),
			DrizzlidbErrorCodeEnum.UpgradeError,
		);
	});

	it("maps list() security exceptions", async () => {
		const securityFactory = {
			cmp: indexedDB.cmp.bind(indexedDB),
			databases: async () => {
				throw new DOMException("blocked by origin policy", "SecurityError");
			},
			deleteDatabase: indexedDB.deleteDatabase.bind(indexedDB),
			open: indexedDB.open.bind(indexedDB),
		} as IDBFactory;

		const driver = createDriver(securityFactory);

		await expectToThrowDrizzlidbErrorAsync(
			() => driver.list(),
			DrizzlidbErrorCodeEnum.SecurityError,
		);
	});

	it("surfaces db-closed transaction edge-case", async () => {
		const { adapter } = await ensureUsersSchema();

		const closedErr = await expectToThrowDrizzlidbErrorAsync(
			() => adapter.trx(["users"], "readwrite", async () => undefined),
			DrizzlidbErrorCodeEnum.TransactionError,
		);

		expect(
			(
				closedErr as DrizzlidbError<
					typeof DrizzlidbErrorCodeEnum.TransactionError
				>
			).details.reason,
		).toBe("db-closed");
	});

	it("throws on manual table reuse after explicit commit", async () => {
		const { adapter } = await ensureUsersSchema();

		let err: unknown;
		let entered = false;
		void adapter
			.trx(["users"], "readwrite", async (tx) => {
				entered = true;
				const manualTable = tx.table<UserRow>("users");

				await manualTable.put(
					{ age: 42, email: "manual@example.com", tag: "m" },
					1,
				);
				await tx.commit();

				try {
					await manualTable.get(1);
				} catch (e) {
					err = e;
				}
			})
			.catch(() => undefined);

		await Promise.resolve();
		await Promise.resolve();

		expect(entered).toBe(true);

		expectToThrowDrizzlidbErrorAsync(async () => {
			throw err;
		}, DrizzlidbErrorCodeEnum.TransactionError);

		expect(
			(err as DrizzlidbError<typeof DrizzlidbErrorCodeEnum.TransactionError>)
				.details.reason,
		).toBe("committed");

		await adapter.close();
	});

	it("recreates objectStore from auto table after originating transaction is explicitly committed", async () => {
		const { adapter } = await ensureUsersSchema();
		const schema = adapter.schema;

		let autoTable: StorageTable | null = null;
		let entered = false;
		await adapter
			.trx(["users"], "readwrite", async (tx) => {
				entered = true;
				autoTable = await schema.getTable<UserRow>({
					name: "users",
					trx: tx as never,
				});
				expect(autoTable).not.toBeNull();

				if (!autoTable) return;

				await autoTable.put(
					{ age: 18, email: "precommit@example.com", tag: "x" },
					1,
				);
				await tx.commit();
			})
			.catch(() => undefined);

		await Promise.resolve();
		await Promise.resolve();

		expect(entered).toBe(true);

		expect(autoTable).not.toBeNull();
		if (!autoTable) return;

		await (autoTable as StorageTable).put(
			{ age: 19, email: "postcommit@example.com", tag: "y" },
			2,
		);
		expect(await (autoTable as StorageTable).get(2)).toEqual({
			age: 19,
			email: "postcommit@example.com",
			id: 2,
			tag: "y",
		});
		expect(await (autoTable as StorageTable).count()).toBe(2);

		await adapter.close();
	});
});
