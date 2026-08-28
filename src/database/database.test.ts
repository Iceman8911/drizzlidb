import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
} from "bun:test";
import { InMemoryStorageDriver } from "@/adapter/memory";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import {
	expectToThrowDrizzlidbError,
	expectToThrowDrizzlidbErrorAsync,
} from "@/error/test";
import { number, serial, string } from "../column";
import { QueryBuilderContext } from "../query-builder/context";
import { createTable } from "../table";
import { createDatabase, DrizzlidbDatabase } from "./database";

/**
 * NOTE: Table instances memoize their `~init` per instance. To avoid reusing a
 * previous initialization (which would skip schema creation in a fresh store),
 * tests create fresh table instances per database.
 */
const createUserTable = () =>
	createTable(
		"UserTable",
		{
			age: number(),
			id: serial(),
			name: string(),
		},
		({ id }, { pk }) => [pk().on(id)],
	);

const createPostTable = () =>
	createTable(
		"PostTable",
		{
			authorId: number(),
			body: string(),
			id: serial(),
			title: string(),
		},
		({ id }, { pk }) => [pk().on(id)],
	);

const createUnusedTable = () =>
	createTable("Unused", { id: serial() }, ({ id }, { pk }) => [pk().on(id)]);

type UserTable = ReturnType<typeof createUserTable>;
type PostTable = ReturnType<typeof createPostTable>;

const driver = InMemoryStorageDriver();
let db!: DrizzlidbDatabase<[UserTable, PostTable]>;

beforeEach(async () => {
	db = await createDatabase({
		driver,
		name: "test-db",
		tables: [createUserTable(), createPostTable()],
	});
});

afterEach(async () => {
	const dbNames = await driver.list();

	await Promise.all(dbNames.map((name) => driver.destroy(name)));
});

describe(createDatabase, () => {
	it("should resolve to an initialized DrizzlidbDatabase", async () => {
		expect(db).toBeInstanceOf(DrizzlidbDatabase);
	});

	it("should be usable after initialization", () => {
		expect(db.isOpen).toBeTrue();

		expect(() => {
			db.from("UserTable");
		}).not.toThrow();
	});

	it("should throw when calling from() before initialization", () => {
		const uninitializedDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
			driver,
			name: "uninit-db",
			tables: [createUserTable(), createPostTable()],
		});

		expectToThrowDrizzlidbError(() => {
			uninitializedDb.from(createUserTable());
		}, DrizzlidbErrorCodeEnum.InternalError);
	});
});

describe(DrizzlidbDatabase, () => {
	describe("Type inference", () => {
		it("should infer the table tuple type from the config", () => {
			expectTypeOf(db).toEqualTypeOf<
				DrizzlidbDatabase<[UserTable, PostTable]>
			>();
		});
	});

	const DrizzlidbDatabasePrototype = DrizzlidbDatabase.prototype;

	describe(DrizzlidbDatabasePrototype.from, () => {
		it("should return a QueryBuilderContext instance by reference", () => {
			const ctx = db.from(createUserTable());

			expect(ctx).toBeInstanceOf(QueryBuilderContext);
		});

		it("should return a QueryBuilderContext instance by name", () => {
			const ctx = db.from("PostTable");

			expect(ctx).toBeInstanceOf(QueryBuilderContext);
		});

		it("should narrow the selected table from .from() by reference", () => {
			const ctx = db.from(createUserTable());

			expectTypeOf(ctx).toEqualTypeOf<QueryBuilderContext<UserTable>>();
		});

		it("should narrow the selected table from .from() by name", () => {
			const ctx = db.from("PostTable");

			expectTypeOf(ctx).toEqualTypeOf<QueryBuilderContext<PostTable>>();
		});

		it("should not accept more than a single table name or reference", () => {
			// NOTE: `from()` only declares a single parameter, so extra
			// arguments are silently ignored at runtime. The `@ts-expect-error`
			// directives below verify the type-level rejection.
			expect(() => {
				//@ts-expect-error Should error since it's more than one
				db.from("PostTable", "UserTable");
			}).not.toThrow();

			expect(() => {
				//@ts-expect-error Should error since it's more than one
				db.from(createUserTable(), "PostTable");
			}).not.toThrow();
		});

		it("should throw an InvalidSchema error for an unknown table name or reference", () => {
			expectToThrowDrizzlidbError(
				//@ts-expect-error Should error since it doesn't exist
				() => db.from("NonExistent"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			expectToThrowDrizzlidbError(
				//@ts-expect-error Should error since it doesn't exist
				() => db.from(createUnusedTable()),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe(DrizzlidbDatabasePrototype.trx, () => {
		it("should pass a bound .from() callback scoped to the transaction", async () => {
			const result = await db.trx(
				[createUserTable()],
				"readonly",
				async (from) => {
					const ctx = from(createUserTable());

					expect(ctx).toBeInstanceOf(QueryBuilderContext);
					return true;
				},
			);

			expect(result).toBe(true);
		});

		it("should support readonly and readwrite modes", async () => {
			const readonlyResult = await db.trx(
				[createUserTable()],
				"readonly",
				async () => "readonly-ok",
			);
			const readwriteResult = await db.trx(
				[createUserTable()],
				"readwrite",
				async () => "readwrite-ok",
			);

			expect(readonlyResult).toBe("readonly-ok");
			expect(readwriteResult).toBe("readwrite-ok");
		});

		it("should reject an unknown table name inside the transaction callback", async () => {
			expect(
				db.trx([createUserTable()], "readonly", (from) => {
					from("NonExistent" as never);
					return Promise.resolve();
				}),
			).rejects.toThrow(DrizzlidbError);
		});
	});

	describe("Lifecycle", () => {
		describe("open()", () => {
			it("should be idempotent while already open (single connect)", async () => {
				const rawDb = await createDatabase({
					driver,
					name: "reopen-db",
					tables: [createUserTable(), createPostTable()],
				});

				const adapterBefore = rawDb["~adapter"];

				const result = await rawDb.open();

				expect(result).toBe(rawDb);
				expect(rawDb.isOpen).toBeTrue();
				expect(rawDb["~adapter"]).toBe(adapterBefore);
			});

			it("should be idempotent when ~init() is called multiple times", async () => {
				const rawDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
					driver,
					name: "idempotent-db",
					tables: [createUserTable(), createPostTable()],
				});

				const initPromise1 = rawDb["~init"]();
				const initPromise2 = rawDb["~init"]();

				const [rawDb2, rawDb3] = await Promise.all([
					initPromise1,
					initPromise2,
				]);

				expect(rawDb).toStrictEqual(rawDb2);
				expect(rawDb2).toStrictEqual(rawDb3);
				expect(rawDb3).toStrictEqual(rawDb);
			});

			it("should reopen the same instance after close()", async () => {
				await db.close();
				expect(db.isOpen).toBeFalse();

				await db.open();

				expect(db.isOpen).toBeTrue();
				expect(() => db.from("UserTable")).not.toThrow();
			});

			it("should reject opening a deleted database", async () => {
				const name = "deleted-reopen-db";

				const localDb = await createDatabase({
					driver,
					name,
					tables: [createUserTable(), createPostTable()],
				});

				await localDb.close();
				await localDb.delete();
				expect(localDb.isOpen).toBeFalse();

				await expectToThrowDrizzlidbErrorAsync(
					() => localDb.open(),
					DrizzlidbErrorCodeEnum.InternalError,
				);
			});

			it("should be callable after close() on an uninitialized database", async () => {
				const rawDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
					driver,
					name: "uninit-close-db",
					tables: [createUserTable(), createPostTable()],
				});

				await rawDb.close();
				expect(rawDb.isOpen).toBeFalse();

				await rawDb.open();
				expect(rawDb.isOpen).toBeTrue();
			});
		});

		describe("close()", () => {
			it("should close the connection without removing data", async () => {
				await db.close();

				const listed = await driver.list();

				expect(db.isOpen).toBeFalse();
				expect(listed).toContain("test-db");
			});

			it("should be idempotent when called multiple times", async () => {
				await db.close();
				await db.close();

				expect(db.isOpen).toBeFalse();
				expect(await driver.list()).toContain("test-db");
			});

			it("should be a no-op on an uninitialized database", async () => {
				const rawDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
					driver,
					name: "uninit-close-db",
					tables: [createUserTable(), createPostTable()],
				});

				await rawDb.close();

				expect(rawDb.isOpen).toBeFalse();
			});

			it("should throw when using the database after close()", async () => {
				await db.close();

				expectToThrowDrizzlidbError(() => {
					db.from("UserTable");
				}, DrizzlidbErrorCodeEnum.InternalError);

				// The database is still fully usable after being reopened.
				await db.open();
				expect(() => db.from("UserTable")).not.toThrow();
			});
		});

		describe("delete()", () => {
			it("should delete the database when closed", async () => {
				const name = "delete-target-db";

				const localDb = await createDatabase({
					driver,
					name,
					tables: [createUserTable(), createPostTable()],
				});

				await localDb.close();
				await localDb.delete();

				expect(await driver.list()).not.toContain(name);
			});

			it("should throw when the database is open", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() => db.delete(),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("should be idempotent when called multiple times", async () => {
				await db.close();
				await db.delete();
				await db.delete();

				expect(await driver.list()).not.toContain("test-db");
			});
		});

		describe("destroy()", () => {
			it("should destroy an open database (close + delete)", async () => {
				const name = "destroy-target-db";

				const localDb = await createDatabase({
					driver,
					name,
					tables: [createUserTable(), createPostTable()],
				});

				await localDb.destroy();

				expect(localDb.isOpen).toBeFalse();
				expect(await driver.list()).not.toContain(name);
			});

			it("should destroy a closed database", async () => {
				const name = "destroy-closed-db";

				const localDb = await createDatabase({
					driver,
					name,
					tables: [createUserTable(), createPostTable()],
				});

				await localDb.close();
				await localDb.destroy();

				expect(await driver.list()).not.toContain(name);
			});

			it("should be idempotent when called multiple times", async () => {
				await db.destroy();
				await db.destroy();

				expect(await driver.list()).not.toContain("test-db");
			});

			it("should be a no-op on an uninitialized database", async () => {
				const rawDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
					driver,
					name: "uninit-destroy-db",
					tables: [createUserTable(), createPostTable()],
				});

				expect(rawDb.isOpen).toBeFalse();
				expect(await driver.list()).not.toContain("uninit-destroy-db");
			});
		});
	});

	describe("version", () => {
		it("should expose the computed database version", () => {
			expect(db.version).toBe(2);
		});

		it("should throw when the database has no tables", () => {
			const emptyDb = new DrizzlidbDatabase({
				driver,
				name: "empty-db",
				//@ts-expect-error force an empty table list to test the error case
				tables: [],
			});

			expectToThrowDrizzlidbError(
				() => emptyDb.version,
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
