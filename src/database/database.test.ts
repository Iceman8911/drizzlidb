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
import { expectToThrowDrizzlidbError } from "@/error/test";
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
	await db.destroy();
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
			expectToThrowDrizzlidbError(
				//@ts-expect-error Should error since it's more than one
				() => db.from("PostTable", "UserTable"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			expectToThrowDrizzlidbError(
				//@ts-expect-error Should error since it's more than one
				() => db.from(createUserTable(), "PostTable"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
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
		it("should be idempotent when ~init() is called multiple times", async () => {
			const rawDb = new DrizzlidbDatabase<[UserTable, PostTable]>({
				driver,
				name: "idempotent-db",
				tables: [createUserTable(), createPostTable()],
			});

			const initPromise1 = rawDb["~init"]();
			const initPromise2 = rawDb["~init"]();

			const [rawDb2, rawDb3] = await Promise.all([initPromise1, initPromise2]);

			expect(rawDb).toStrictEqual(rawDb2);
			expect(rawDb2).toStrictEqual(rawDb3);
			expect(rawDb3).toStrictEqual(rawDb);

			await rawDb.destroy();
		});

		it("should close the connection without removing data", async () => {
			await db.close();

			const listed = await driver.list();

			expect(listed).toContain("test-db");
		});

		it("should delete the database", async () => {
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

		it("should destroy an open database (close + delete)", async () => {
			const name = "destroy-target-db";

			const localDb = await createDatabase({
				driver,
				name,
				tables: [createUserTable(), createPostTable()],
			});

			await localDb.destroy();

			expect(await driver.list()).not.toContain(name);
		});
	});
});
