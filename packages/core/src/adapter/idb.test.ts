import "fake-indexeddb/auto";
import { beforeEach, describe, expect, expectTypeOf, it, mock } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbErrorAsync } from "../shared/test";
import type { IdbTypeDirectlyIndexable } from "../shared/types/idb";
import { getRandomUuid } from "../shared/util";
import type { StorageTable } from "./base";
import {
	IdbStorageAdapter,
	IdbStorageDriver,
	IdbStorageIndex,
	IdbStorageSchema,
	IdbStorageTable,
	IdbStorageTransaction,
} from "./idb";

type UserRow = {
	age: number;
	email: string;
	id: number;
	tag?: string;
};

const driver = new IdbStorageDriver(indexedDB);

const TEST_DB_NAMES = ["foo", "bar"];

const createDbName = () => `idb-adapter-test-${getRandomUuid()}`;

const resetDatabases = async () => {
	const deletionPromises: Promise<void>[] = [];

	for (const name of await driver.list()) {
		deletionPromises.push(driver.destroy(name));
	}

	await Promise.all(deletionPromises);

	if ((await driver.list()).length) throw new Error("Database deletion failed");
};

beforeEach(async () => {
	await resetDatabases();
});

const initializeUsersTable = async (dbName = createDbName()) => {
	const adapter = await driver.open(dbName, {
		onUpgrade: async ({ adapter, trx }) => {
			const schema = adapter.schema;

			await schema.createTable<UserRow>({
				name: "users",
				options: { autoIncrement: true, keyPath: "id" },
				trx,
			});

			await schema.createIndex({
				keyPath: "email",
				name: "users_email_idx",
				options: { unique: true },
				table: "users",
				trx,
			});

			await schema.createIndex({
				keyPath: "tag",
				name: "users_tag_idx",
				table: "users",
				trx,
			});
		},
	});

	return { adapter, dbName, driver };
};

const closeDbs = async (...dbs: ReadonlyArray<IdbStorageAdapter>) =>
	Promise.all(dbs.map((db) => db.close()));

describe(IdbStorageDriver.name, () => {
	describe(`${IdbStorageDriver.prototype.open.name}()`, () => {
		it("should create databases", async () => {
			for (const name of TEST_DB_NAMES) {
				await driver.open(name).then(closeDbs);

				expect(driver.list()).resolves.toContain(name);
			}

			expect(driver.list()).resolves.toContainAllValues(TEST_DB_NAMES);
		});

		it("should create databases with default versions of 1 or an explictly given version that is not 0", async () => {
			const fooAdapter = await driver.open("foo");

			expect(fooAdapter.version).toBe(1);

			const barAdapter = await driver.open("bar", { version: 2 });

			expect(barAdapter.version).toBe(2);

			await expectToThrowDrizzlidbErrorAsync(
				() => driver.open("baz", { version: 0 }).then(closeDbs),
				DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
			);

			await closeDbs(fooAdapter, barAdapter);
		});

		it("should open existing databases with their stored version number if an explicit number isn't given", async () => {
			await driver.open("foo", { version: 5 }).then(closeDbs);

			const existing = await driver.open("foo");

			expect(existing.version).toBe(5);

			await closeDbs(existing);
		});

		it("should throw when trying to open a database with a lower version than what exists", async () => {
			await driver.open("foo", { version: 2 }).then(closeDbs);

			await expectToThrowDrizzlidbErrorAsync(
				() => driver.open("foo", { version: 1 }).then(closeDbs),
				DrizzlidbErrorCodeEnum.DatabaseVersionInvalid,
			);
		});

		it("should call the upgrade callback only once when opening a database with a newer version", async () => {
			const fn = mock(() => {});

			await driver.open("foo", { onUpgrade: fn, version: 2 }).then(closeDbs);

			expect(fn).toHaveBeenCalledTimes(1);

			fn.mockClear();

			await driver.open("foo", { onUpgrade: fn, version: 2 }).then(closeDbs);

			expect(fn).toHaveBeenCalledTimes(0);
		});

		it("should throw on successive multiple opens of the same database as long as it isn't closed", async () => {
			await expectToThrowDrizzlidbErrorAsync(async () => {
				await Promise.all([driver.open("foo"), driver.open("foo")]);
			}, DrizzlidbErrorCodeEnum.DatabaseOpenConflict);

			await driver.open("bar");
			await expectToThrowDrizzlidbErrorAsync(
				() => driver.open("bar"),
				DrizzlidbErrorCodeEnum.DatabaseOpenConflict,
			);

			await driver.open("foobar").then(closeDbs);
			expect(driver.open("foobar")).resolves.toBeInstanceOf(IdbStorageAdapter);
		});
	});

	describe(`${IdbStorageDriver.prototype.delete.name}()`, () => {
		it("should delete closed databases", async () => {
			for (const name of TEST_DB_NAMES) {
				await driver.open(name).then(closeDbs);

				await driver.delete(name);
			}

			expect(driver.list()).resolves.toBeEmpty();
		});

		it("should throw on attempting to delete an open database", async () => {
			const db = await driver.open("foo");

			await expectToThrowDrizzlidbErrorAsync(
				() => driver.delete("foo"),
				DrizzlidbErrorCodeEnum.DatabaseDeletionFailed,
			);

			await closeDbs(db);
		});

		it("should recreate db after deletion then reopen correctly", async () => {
			await driver.open("foo").then(closeDbs);
			await driver.delete("foo");

			const reopened = await driver.open("foo");

			expect(reopened.version).toBe(1);
		});

		it("should handle deleting non-existent database", async () => {
			expect(driver.delete("ghost")).resolves.toBeUndefined();
		});

		it("should fail if database is opening while deletion is attempted", async () => {
			const openPromise = driver.open("foo");

			await expectToThrowDrizzlidbErrorAsync(
				() => driver.delete("foo"),
				DrizzlidbErrorCodeEnum.DatabaseDeletionFailed,
			);

			await openPromise;
		});
	});

	describe(`${IdbStorageDriver.prototype.destroy.name}()`, () => {
		it("should close databases even when opened", async () => {
			await driver.open("foo");

			await driver.destroy("foo");

			expect(driver.list()).resolves.not.toContain("foo");
		});

		it("should be idempotent", async () => {
			await driver.open("foo");
			await driver.destroy("foo");
			await driver.destroy("foo");

			expect(driver.list()).resolves.not.toContain("foo");
		});
	});

	describe(`${IdbStorageDriver.prototype.list.name}()`, () => {
		it("should list existing databases", async () => {
			for (const name of TEST_DB_NAMES) {
				await driver.open(name).then(closeDbs);
			}

			expect(driver.list()).resolves.toContainAllValues(TEST_DB_NAMES);
			expectTypeOf(driver.list()).resolves.toEqualTypeOf<readonly string[]>();
		});

		it("should reflect deletions immediately", async () => {
			await driver.open("foo").then(closeDbs);
			await driver.delete("foo");

			expect(driver.list()).resolves.not.toContain("foo");
		});
	});

	it("should remain stable under concurrent mixed operations", async () => {
		await Promise.all([driver.open("a"), driver.open("b"), driver.open("c")]);

		await Promise.all([
			driver.destroy("a"),
			driver.destroy("b"),
			driver.open("d"),
		]);

		const list = await driver.list();

		expect(list).toEqual(expect.arrayContaining(["c", "d"]));
	});
});

describe(IdbStorageAdapter.name, () => {
	describe(`${IdbStorageAdapter.prototype.close.name}()`, async () => {
		it("should be idempotent", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.close();
			await adapter.close();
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

			expect(adapter.schema).toBeInstanceOf(IdbStorageSchema);
		});
	});

	describe(`${IdbStorageAdapter.prototype.trx.name}()`, async () => {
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
				DrizzlidbErrorCodeEnum.InternalError,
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
	});

	describe("version", async () => {
		it("should expose the current database version", async () => {
			const dbName = createDbName();

			const adapter = await driver.open(dbName, { version: 5 });

			expect(adapter.version).toBe(5);
		});
	});
});

describe(IdbStorageSchema.name, () => {
	describe(`${IdbStorageSchema.prototype.createTable.name}()`, () => {
		it("should create a table during upgrade", async () => {
			const dbName = createDbName();

			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						options: { keyPath: "id" },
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
					table = await adapter.schema.createTable<UserRow>({
						name: "users",
						options: { keyPath: "id" },
						trx: trx,
					});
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
					await adapter.schema.createTable<UserRow>({
						name: "users",
						options: {
							autoIncrement: true,
							keyPath: "id",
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

		it("should throw when creating duplicate tables", async () => {
			const dbName = createDbName();

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					driver.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								trx: trx,
							});

							await adapter.schema.createTable({
								name: "users",
								trx: trx,
							});
						},
						version: 1,
					}),
				DrizzlidbErrorCodeEnum.UpgradeError,
			);
		});
	});

	describe(`${IdbStorageSchema.prototype.createIndex.name}()`, () => {
		it("should create an index during upgrade", async () => {
			const dbName = createDbName();

			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						options: { keyPath: "id" },
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "email",
						name: "users_email_idx",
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
			const adapter = await driver.open("foo", {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "email",
						name: "users_email_idx",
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
		});

		it("should throw when creating duplicate indexes", async () => {
			const dbName = createDbName();

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					driver.open(dbName, {
						onUpgrade: async ({ adapter, trx }) => {
							await adapter.schema.createTable({
								name: "users",
								options: { keyPath: "id" },
								trx: trx,
							});

							await adapter.schema.createIndex({
								keyPath: "email",
								name: "users_email_idx",
								table: "users",
								trx: trx,
							});

							await adapter.schema.createIndex({
								keyPath: "email",
								name: "users_email_idx",
								table: "users",
								trx: trx,
							});
						},
					}),
				DrizzlidbErrorCodeEnum.UpgradeError,
			);
		});
	});

	describe(`${IdbStorageSchema.prototype.deleteTable.name}()`, () => {
		it("should delete existing tables", async () => {
			const dbName = createDbName();

			await driver
				.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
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
				await upgraded.schema.getTable({
					name: "users",
				}),
			).toBeNull();
		});
	});

	describe(`${IdbStorageSchema.prototype.deleteIndex.name}()`, () => {
		it("should delete indexes", async () => {
			const dbName = createDbName();

			await driver
				.open(dbName, {
					onUpgrade: async ({ adapter, trx }) => {
						await adapter.schema.createTable({
							name: "users",
							options: { keyPath: "id" },
							trx: trx,
						});

						await adapter.schema.createIndex({
							keyPath: "email",
							name: "users_email_idx",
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
						options: { keyPath: "id" },
						trx: trx,
					});
				},
			});

			expect(await db.schema.listIndexes({ table: "users" })).not.toContain(
				"ghost",
			);
		});
	});

	describe(`${IdbStorageSchema.prototype.getTable.name}()`, () => {
		it("should return existing tables", async () => {
			const { adapter } = await initializeUsersTable();

			const table = await adapter.schema.getTable<UserRow>({
				name: "users",
			});

			expect(table).not.toBeNull();
			expect(table?.name).toBe("users");
		});

		it("should return null for missing tables", async () => {
			const { adapter } = await initializeUsersTable();

			const table = await adapter.schema.getTable({
				name: "ghost",
			});

			expect(table).toBeNull();
		});
	});

	describe(`${IdbStorageSchema.prototype.hasIndex.name}()`, () => {
		it("should return true for existing indexes", async () => {
			const adapter = await driver.open("foo", {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						options: { keyPath: "id" },
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "email",
						name: "users_email_idx",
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

	describe(`${IdbStorageSchema.prototype.listIndexes.name}()`, () => {
		it("should list indexes for a table", async () => {
			const adapter = await driver.open("foo", {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						options: { keyPath: "id" },
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "email",
						name: "users_email_idx",
						table: "users",
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "age",
						name: "users_age_idx",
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
		});

		it("should return empty array for tables without indexes", async () => {
			const adapter = await driver.open("foo", {
				async onUpgrade({ adapter, trx }) {
					await adapter.schema.createTable({
						name: "users",
						options: { keyPath: "id" },
						trx: trx,
					});
				},
			});

			expect(
				await adapter.schema.listIndexes({
					table: "users",
				}),
			).toEqual([]);
		});
	});

	describe(`${IdbStorageSchema.prototype.listTables.name}()`, () => {
		it("should list all tables", async () => {
			const dbName = createDbName();

			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter, trx }) => {
					await adapter.schema.createTable({
						name: "users",
						trx: trx,
					});

					await adapter.schema.createTable({
						name: "posts",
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
							trx: trx,
						});

						await adapter.schema.createTable({
							name: "posts",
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
						options: { keyPath: "id" },
						trx: trx,
					});

					await adapter.schema.createIndex({
						keyPath: "email",
						name: "users_email_idx",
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
});

describe(IdbStorageTransaction.name, () => {
	describe(`${IdbStorageTransaction.prototype.abort.name}()`, () => {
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

	describe(`${IdbStorageTransaction.prototype.commit.name}()`, () => {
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
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						trx
							.table<UserRow>("users")
							.add({ age: 3, email: "abd@gmail.com", id: 1 }),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);

				await expectToThrowDrizzlidbErrorAsync(
					() => trx.table<UserRow>("users").delete(1),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);

				await expectToThrowDrizzlidbErrorAsync(
					() => trx.table<UserRow>("users").deleteMany({ only: 1 }),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);

				await expectToThrowDrizzlidbErrorAsync(
					() => trx.table<UserRow>("users").clear(),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						trx
							.table<UserRow>("users")
							.put({ age: 3, email: "abd@gmail.com", id: 1 }),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						trx
							.table<UserRow>("users")
							.putMany([{ value: { age: 3, email: "abd@gmail.com", id: 1 } }]),
					DrizzlidbErrorCodeEnum.ReadOnlyError,
				);
			});
		});

		it("should expose readwrite transaction mode", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (trx) => {
				expect(trx.mode).toBe("readwrite");
			});
		});
	});

	describe(`${IdbStorageTransaction.prototype.table.name}()`, () => {
		it("should retrieve transaction-bound table handles", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (trx) => {
				const table = trx.table<UserRow>("users");

				expect(table).toBeDefined();
				expect(table.name).toBe("users");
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

	describe(`${IdbStorageTransaction.prototype.waitFor.name}()`, () => {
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
	});
});

describe(IdbStorageTable.name, () => {
	describe("name", () => {
		it("should expose the table name", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (tx) => {
				const table = tx.table("users");
				expect(table.name).toBe("users");
			});
		});
	});

	describe("add()", () => {
		it("should insert a new record and return key", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.add({ age: 20, email: "a@test.com", id: 1 });

				await expectToThrowDrizzlidbErrorAsync(
					() => table.add({ age: 30, email: "b@test.com", id: 1 }),
					DrizzlidbErrorCodeEnum.ConstraintViolation,
				);

				expect(table.get(1)).resolves.toStrictEqual({
					age: 20,
					email: "a@test.com",
					id: 1,
				});
			});
		});
	});

	describe("put()", () => {
		it("should insert or overwrite record", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const table = tx.table<UserRow>("users");
				expect(await table.get(999)).toBeUndefined();
			});
		});
	});

	describe("delete()", () => {
		it("should delete existing record", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a@test.com", id: 1 });

				await table.delete(1);

				expect(await table.get(1)).toBeUndefined();
			});
		});

		it("should not throw if record does not exist", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a@test.com", id: 1 });
				await table.put({ age: 21, email: "b@test.com", id: 2 });

				await table.deleteMany([1, 2]);

				expect(await table.get(1)).toBeUndefined();
				expect(await table.get(2)).toBeUndefined();
			});
		});

		it("should delete by range", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });
				await table.put({ age: 21, email: "b", id: 2 });
				await table.put({ age: 22, email: "c", id: 3 });

				await table.deleteMany({
					gt: { key: 1, open: false },
					lt: { key: 3, open: false },
				});

				expect(await table.get(2)).toBeUndefined();
			});
		});
	});

	describe("getMany()", () => {
		it("should preserve order of keys", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });
				await table.put({ age: 21, email: "b", id: 2 });
				await table.put({ age: 22, email: "c", id: 3 });

				const res = await table.getMany([3, 1, 2]);

				expect(res.map((x) => x?.id)).toEqual([3, 1, 2]);
			});
		});
	});

	describe("has()", () => {
		it("should detect existence", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });

				expect(await table.has(1)).toBe(true);
				expect(await table.has(2)).toBe(false);
			});
		});
	});

	describe("count()", () => {
		it("should count records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });
				await table.put({ age: 21, email: "b", id: 2 });

				expect(await table.count()).toBe(2);
			});
		});
	});

	describe("clear()", () => {
		it("should remove all records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });
				await table.clear();

				expect(await table.count()).toBe(0);
			});
		});
	});

	describe("getAll()", () => {
		it("should return all values", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				await table.put({ age: 20, email: "a", id: 1 });

				const keys = await table.getAllKeys();

				expect(keys).toContain(1);
			});
		});
	});

	describe("scan()", () => {
		it("should stream records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const table = tx.table<UserRow>("users");
				const idx = table.index("users_email_idx");

				expect(idx.count).toBeFunction();
				expect(idx.get).toBeFunction();
				expect(idx.getAll).toBeFunction();
				expect(
					Array.isArray(idx.keyPath) || typeof idx.keyPath === "string",
				).toBeTrue();
				expect(idx.name).toBe("users_email_idx");
				expect(idx.scan).toBeFunction();
			});
		});
	});
});

describe(IdbStorageIndex.name, () => {
	describe("name", () => {
		it("should expose the index name", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_email_idx");

				expect(idx.name).toBe("users_email_idx");
			});
		});
	});

	describe("keyPath", () => {
		it("should expose the configured keyPath", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_email_idx");

				expect(idx.keyPath).toBe("email");
			});
		});
	});

	describe("get()", () => {
		it("should retrieve first matching record by index key", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				await tx.table<UserRow>("users").put({
					age: 20,
					email: "a@test.com",
					id: 1,
				});
			});

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_email_idx");

				expect(await idx.get("a@test.com")).toEqual({
					age: 20,
					email: "a@test.com",
					id: 1,
				});
			});
		});

		it("should return undefined for missing index key", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_email_idx");

				expect(await idx.get("ghost@test.com")).toBeUndefined();
			});
		});
	});

	describe("count()", () => {
		it("should count matching indexed records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

				expect(await idx.count({ only: "admin" })).toBe(2);
				expect(await idx.count({ only: "user" })).toBe(1);
			});
		});

		it("should return 0 for unmatched ranges", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

				expect(await idx.count({ only: "ghost" })).toBe(0);
			});
		});
	});

	describe("getAll()", () => {
		it("should retrieve all matching indexed records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				for (let i = 1; i <= 5; i++) {
					await table.put({
						age: i,
						email: `${i}@test.com`,
						id: i,
						tag: "admin",
					});
				}
			});

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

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
	});

	describe("getAllKeys()", () => {
		it("should retrieve matching primary keys", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

				expect(
					await idx.getAllKeys({
						range: {
							only: "ghost",
						},
					}),
				).toEqual([]);
			});
		});
	});

	describe("scan()", () => {
		it("should stream indexed records", async () => {
			const { adapter } = await initializeUsersTable();

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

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

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

				const results: Array<{
					key: IdbTypeDirectlyIndexable;
					primaryKey: IdbTypeDirectlyIndexable;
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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				for (let i = 1; i <= 3; i++) {
					await table.put({
						age: i,
						email: `${i}@test.com`,
						id: i,
						tag: `tag-${i}`,
					});
				}
			});

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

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

			await adapter.trx(["users"], "readwrite", async (tx) => {
				const table = tx.table<UserRow>("users");

				for (let i = 1; i <= 5; i++) {
					await table.put({
						age: i,
						email: `${i}@test.com`,
						id: i,
						tag: "shared",
					});
				}
			});

			await adapter.trx(["users"], "readonly", async (tx) => {
				const idx = tx.table<UserRow>("users").index("users_tag_idx");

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
});
