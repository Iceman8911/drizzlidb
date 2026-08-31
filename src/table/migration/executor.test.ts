import { afterAll, describe, expect, it } from "bun:test";
import type { Promisable } from "type-fest";
import type { StorageTable } from "@/adapter/base";
import { IdbStorageDriver } from "@/adapter/idb";
import {
	array,
	bigint,
	blob,
	boolean,
	date,
	email,
	json,
	number,
	serial,
	string,
} from "@/column";
import { getColumnFromColumnLike } from "@/column/base";
import { createDatabase, type DrizzlidbDatabase } from "@/database";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { mapIterable } from "@/shared/iteration";
import { getRandomUuid } from "@/shared/util";
import { createIdxName } from "../index-builder";
import { InternalTableEnum } from "../internal/enum";
import type { GetInternalTableSchema } from "../internal/schema";
import {
	createTable,
	type DrizzlidbTableOptions,
	MIN_TABLE_VERSION,
	type Table,
} from "../table";
import "fake-indexeddb/auto";
import { rehashMigrationsFromScratch } from "./executor";
import type { MigrationHash, MigrationOperationHash } from "./hash";

const driver = new IdbStorageDriver();
const getDbName = () => `Test DB - ${getRandomUuid()}`;

afterAll(async () => {
	const dbNames = await driver.list();

	await Promise.all(dbNames.map((dbName) => driver.destroy(dbName)));
});

const expectToThrowAdapterError = async (cb: () => Promise<unknown>) =>
	expectToThrowDrizzlidbErrorAsync(cb, DrizzlidbErrorCodeEnum.AdapterError);

const expectToThrowAdapterAndMigrationError = async (
	cb: () => Promise<unknown>,
) =>
	expectToThrowDrizzlidbErrorAsync(
		cb,
		DrizzlidbErrorCodeEnum.AdapterError,
	).then((err) => {
		expect(err.cause).toBeInstanceOf(DrizzlidbError);
		expect(DrizzlidbError.toErr(err.cause as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.MigrationError,
		);

		return err;
	});

type InternalTableMetaSchema = GetInternalTableSchema<
	typeof InternalTableEnum.TableMeta
>["shape"];

const setTableMetadata = (
	db: DrizzlidbDatabase,
	payload: InternalTableMetaSchema,
) =>
	db["~adapter"].trx([InternalTableEnum.TableMeta], "readwrite", (tx) =>
		tx.table<InternalTableMetaSchema>(InternalTableEnum.TableMeta).put(payload),
	);

const getTableMetadata = (db: DrizzlidbDatabase, tableName: string) =>
	db["~adapter"].trx([InternalTableEnum.TableMeta], "readonly", (tx) =>
		tx
			.table<InternalTableMetaSchema>(InternalTableEnum.TableMeta)
			.get(tableName),
	);

const getAllTableMetadata = (db: DrizzlidbDatabase) =>
	db["~adapter"].trx([InternalTableEnum.TableMeta], "readonly", (tx) =>
		tx.table<InternalTableMetaSchema>(InternalTableEnum.TableMeta).getAll(),
	);

const getRequiredTableMetadata = async (
	db: DrizzlidbDatabase,
	tableName: string,
) => {
	const meta = await getTableMetadata(db, tableName);

	if (!meta) throw new Error(`Missing metadata for table '${tableName}'`);

	return meta;
};

const queryTable = async <TTable extends Table, TReturnVal>(
	db: DrizzlidbDatabase,
	table: TTable,
	cb: (
		storageTable: StorageTable<TTable["$inferSelect"]>,
	) => Promisable<TReturnVal>,
): Promise<TReturnVal> =>
	db["~adapter"].trx([table.name], "readwrite", async (tx) =>
		cb(tx.table(table.name)),
	);

const seedRows = <TTable extends Table>(
	db: DrizzlidbDatabase,
	table: TTable,
	...rows: ReadonlyArray<TTable["$inferSelect"]>
) =>
	queryTable(db, table, (storageTable) =>
		storageTable.putMany(rows.map((row) => ({ row }))),
	);

const listIndexes = (db: DrizzlidbDatabase, tableName: string) =>
	db["~adapter"].schema.listIndexes({ table: tableName });

const createUsersV1Table = (options?: DrizzlidbTableOptions) =>
	createTable(
		"Users",
		{
			age: number(),
			createdOn: date().defaultNow(),
			email: email(),
			id: serial(),
			name: string(),
			profileImage: blob<File>().nullable(),
		},
		({ id, name }, { pk, index }) => [
			pk().on(id),
			index("name_index").on(name),
		],
		options,
	);

type UsersV1 = ReturnType<typeof createUsersV1Table>["$inferSelect"];

const createPostsV1Table = (options?: DrizzlidbTableOptions) =>
	createTable(
		"Posts",
		{
			createdOn: date().defaultNow(),
			message: string(),
			postsId: number(),
			userId: number(),
		},
		({ userId, postsId, createdOn }, { pk, index }) => [
			pk().on(userId, postsId),
			index().on(createdOn),
		],
		options,
	);

describe.concurrent("Migration Executor", () => {
	describe("Version & Lifecycle", () => {
		/** With 3 migrations */
		const createUsersV2Table = (options?: DrizzlidbTableOptions) =>
			createUsersV1Table(options)
				.migrate((migrator) =>
					migrator.addColumn("seed", number(), () => Math.random()),
				)
				.migrate((migrator) => migrator.dropColumn("profileImage"))
				.migrate((migrator) => migrator.renameColumn("name", "fullName"));

		/** With 1 + 3 = 4 migrations */
		const createUsersV3Table = (options?: DrizzlidbTableOptions) =>
			createUsersV2Table(options).migrate((migrator) =>
				migrator.addColumn("isVip", boolean(), false),
			);

		it("opens successfully on a fresh db, with a single table, without migrations at the minimum table versions without metadata change", async () => {
			const name = getDbName();

			const UsersV1 = createUsersV1Table();

			expect(UsersV1["~pendingMigrations"]).toBeEmpty();

			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			expect(db.isOpen).toBeTrue();
			expect(db.version).toBe(UsersV1.version);
			expect(UsersV1.version).toBe(MIN_TABLE_VERSION);
			// No metadata since there are no migrations
			expect(getAllTableMetadata(db)).resolves.toBeArrayOfSize(0);
		});

		it("opens successfully on a fresh db, with multiple tables, without migrations at the minimum table versions without metadata change", async () => {
			const name = getDbName();

			const UsersV1 = createUsersV1Table();
			const PostsV1 = createPostsV1Table();

			expect(UsersV1["~pendingMigrations"]).toBeEmpty();
			expect(PostsV1["~pendingMigrations"]).toBeEmpty();

			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV1, PostsV1],
			});

			expect(db.isOpen).toBeTrue();
			expect(db.version).toBe(UsersV1.version + PostsV1.version);
			expect(db.version).toBeGreaterThan(MIN_TABLE_VERSION);
			expect(UsersV1.version).toBe(MIN_TABLE_VERSION);
			expect(PostsV1.version).toBe(MIN_TABLE_VERSION);
			// No metadata since there are no migrations
			expect(getAllTableMetadata(db)).resolves.toBeArrayOfSize(0);
		});

		it("opens successfully on a fresh db with a single table and migrations, ensuring all migrations are run in the same db upgrade transaction", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("seed", number(), () => Math.random()),
				)
				.migrate((migrator) => migrator.dropColumn("profileImage"))
				.migrate((migrator) => migrator.renameColumn("name", "fullName"));

			expect(UsersV2["~pendingMigrations"]).toBeArrayOfSize(3);

			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV2],
			});

			// All pending migrations have been completed and flushed
			expect(UsersV2["~pendingMigrations"]).toBeEmpty();

			expect(UsersV2.version).toBe(MIN_TABLE_VERSION + 3);
			expect(db.version).toBe(UsersV2.version);

			expect(getAllTableMetadata(db)).resolves.toBeArrayOfSize(1);
			expect(getTableMetadata(db, UsersV2.name)).resolves.toBeDefined();
		});

		it("opens successfully on a fresh db with multiple tables and migrations, ensuring all migrations are run in the same db upgrade transaction", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("seed", number(), () => Math.random()),
				)
				.migrate((migrator) => migrator.dropColumn("profileImage"))
				.migrate((migrator) => migrator.renameColumn("name", "fullName"));

			expect(UsersV2["~pendingMigrations"]).toBeArrayOfSize(3);

			const PostsV2 = createPostsV1Table()
				.migrate((migrator) =>
					migrator.addIndex(({ message }, { idx }) => [idx().on(message)]),
				)
				.migrate((migrator) =>
					migrator.renameIndex("Posts_createdOn_idx", "createdOnIndex"),
				);

			expect(PostsV2["~pendingMigrations"]).toBeArrayOfSize(
				createDefaultUserV1SeedRows().length,
			);

			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV2, PostsV2],
			});

			// All pending migrations have been completed and flushed
			expect(UsersV2["~pendingMigrations"]).toBeEmpty();
			expect(PostsV2["~pendingMigrations"]).toBeEmpty();

			expect(UsersV2.version).toBe(MIN_TABLE_VERSION + 3);
			expect(PostsV2.version).toBe(MIN_TABLE_VERSION + 2);
			expect(db.version).toBe(UsersV2.version + PostsV2.version);

			expect(getAllTableMetadata(db)).resolves.toBeArrayOfSize(
				createDefaultUserV1SeedRows().length,
			);
			expect(getTableMetadata(db, UsersV2.name)).resolves.toBeDefined();
			expect(getTableMetadata(db, PostsV2.name)).resolves.toBeDefined();
		});

		it("keeps migration metadata rows separate when two tables migrate in one DB", async () => {
			const name = getDbName();

			// Users gets 2 migrations, Posts gets 3 — both run in the same upgrade
			// transaction, and each table must land in its own TableMeta row.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.addColumn("seed", number(), 42))
				.migrate((migrator) => migrator.dropColumn("profileImage"));

			const PostsV3 = createPostsV1Table()
				.migrate((migrator) =>
					migrator.addIndex(({ message }, { idx }) => [
						idx("Posts_message_idx").on(message),
					]),
				)
				.migrate((migrator) =>
					migrator.renameIndex("Posts_createdOn_idx", "createdOnIndex"),
				)
				.migrate((migrator) => migrator.addColumn("viewCount", number(), 0));

			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV2, PostsV3],
			});

			const allTableMetadata = await getAllTableMetadata(db);

			expect(allTableMetadata).toHaveLength(2);

			const UsersMeta = await getRequiredTableMetadata(db, UsersV2.name);
			const PostsMeta = await getRequiredTableMetadata(db, PostsV3.name);

			expect(UsersMeta.name).toBe("Users");
			expect(PostsMeta.name).toBe("Posts");
			expect(UsersMeta.version).toBe(MIN_TABLE_VERSION + 2);
			expect(PostsMeta.version).toBe(MIN_TABLE_VERSION + 3);
			expect(UsersMeta.migrationHashes).toHaveLength(2);
			expect(PostsMeta.migrationHashes).toHaveLength(3);
		});

		it("reopening with the same schema is a no-op, leaving the metadata untouched", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table();

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			expect(metaBefore.version).toBe(MIN_TABLE_VERSION + 3);

			await db.close();

			// No new pending migrations, so the driver skips the upgrade and nothing is rewritten
			const ReopenedUsersV2 = createUsersV2Table();

			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [ReopenedUsersV2],
			});

			expect(reopenedDb.isOpen).toBeTrue();
			expect(
				await getRequiredTableMetadata(reopenedDb, ReopenedUsersV2.name),
			).toEqual(metaBefore);
		});

		it("reopening with fewer migrations than persisted throws, leaving metadata untouched", async () => {
			const name = getDbName();
			const UsersV2 = createUsersV2Table();

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			await db.close();

			// The requested version is now lower than the persisted one
			const UsersV1 = createUsersV1Table();

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV1] }),
			);

			// The failed downgrade attempt must not clobber the persisted chain
			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [createUsersV2Table()],
			});

			expect(await getRequiredTableMetadata(reopenedDb, UsersV2.name)).toEqual(
				metaBefore,
			);

			await reopenedDb.close();
		});

		it("runs only the pending suffix when reopening with more migrations", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table();

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			await seedRows(db, UsersV2, {
				age: 30,
				createdOn: new Date(),
				email: "alice@example.com",
				fullName: "Alice",
				id: 1,
				seed: 42,
			});

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			expect(metaBefore.version).toBe(MIN_TABLE_VERSION + 3);
			expect(metaBefore.verifyMigration).toBeTrue();
			expect(metaBefore.migrationHashes).toBeArrayOfSize(3);

			await db.close();

			// One extra migration appended on top of the previously-applied 3
			const UsersV3 = createUsersV3Table();

			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [UsersV3],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedDb,
				UsersV3.name,
			);

			// The persisted 3 hashes were verified in place and only the new one was appended,
			// proving the already-run migrations did not re-execute
			expect(UsersV3.version).toBe(MIN_TABLE_VERSION + 4);
			expect(metaAfter.version).toBe(MIN_TABLE_VERSION + 4);
			expect(metaAfter.verifyMigration).toBeTrue();
			expect(metaAfter.migrationHashes).toBeArrayOfSize(4);
			expect(metaAfter.migrationHashes.slice(0, 3)).toEqual([
				...metaBefore.migrationHashes,
			]);

			// The pre-existing row survived untouched apart from the new column's backfill
			const row = await queryTable(reopenedDb, UsersV3, (table) =>
				table.get(1),
			);

			expect(row).toBeDefined();
			expect(row?.fullName).toBe("Alice");
			expect(row?.isVip).not.toBeUndefined();
		});

		it("throws when a previously-applied migration was edited mid-history (verify on)", async () => {
			const name = getDbName();

			const UsersV3 = createUsersV3Table();

			const db = await createDatabase({ driver, name, tables: [UsersV3] });

			await db.close();

			// The first migration differs from what was persisted (number → string), and a new
			// migration is appended so the upgrade actually re-runs and re-verifies the history
			const TamperedUsersV3 = createUsersV2Table()
				.migrate((migrator) =>
					migrator.addColumn("seedd", string(), "tampered"),
				)
				.migrate((migrator) =>
					migrator.addColumn("seedd2", string(), "tampered"),
				);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [TamperedUsersV3] }),
			);
		});

		it("with verifyMigrations off, no hashes are persisted or verified", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table({ verifyMigrations: false });

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const meta = await getRequiredTableMetadata(db, UsersV2.name);

			expect(meta.verifyMigration).toBeFalse();
			expect(meta.migrationHashes).toBeArrayOfSize(0);
		});

		it("rebuilds the full hash baseline when toggling verifyMigrations from false to true", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table({ verifyMigrations: false });

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			expect(metaBefore.verifyMigration).toBeFalse();
			expect(metaBefore.migrationHashes).toBeArrayOfSize(0);

			await db.close();

			// The previously-unverified migrations are trusted as the baseline and ALL
			// hashes (old + new) are regenerated from scratch
			const UsersV3 = createUsersV3Table();

			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [UsersV3],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedDb,
				UsersV3.name,
			);

			expect(metaAfter.verifyMigration).toBeTrue();
			expect(metaAfter.version).toBe(MIN_TABLE_VERSION + 4);
			expect(metaAfter.migrationHashes).toBeArrayOfSize(4);
		});

		it("clobbers the persisted hashes when toggling verifyMigrations from true to false", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table();

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			expect(metaBefore.verifyMigration).toBeTrue();
			expect(metaBefore.migrationHashes).toBeArrayOfSize(3);

			await db.close();

			const UsersV3 = createUsersV3Table({ verifyMigrations: false });

			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [UsersV3],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedDb,
				UsersV3.name,
			);

			expect(metaAfter.verifyMigration).toBeFalse();
			expect(metaAfter.version).toBe(MIN_TABLE_VERSION + 4);
			expect(metaAfter.migrationHashes).toBeArrayOfSize(0);
		});

		it("with verifyMigrations off across opens, hashes are never written or verified", async () => {
			const name = getDbName();

			const UsersV3 = createUsersV3Table({ verifyMigrations: false });

			const db = await createDatabase({ driver, name, tables: [UsersV3] });

			await db.close();

			// Has 5 migrations
			const UsersV4 = createUsersV2Table({ verifyMigrations: false })
				.migrate((migrator) =>
					migrator.addColumn("seedd", string(), "tampered"),
				)
				.migrate((migrator) =>
					migrator.addColumn("seedd2", string(), "tampered"),
				);

			// If verification ran, this would throw due to "tampering"
			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [UsersV4],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedDb,
				UsersV4.name,
			);

			expect(metaAfter.verifyMigration).toBeFalse();
			expect(metaAfter.version).toBe(MIN_TABLE_VERSION + 5);
			expect(metaAfter.migrationHashes).toBeArrayOfSize(0);
		});

		it("refreshes appliedAtMs whenever a real migration run happens", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV2Table();

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const metaBefore = await getRequiredTableMetadata(db, UsersV2.name);

			expect(metaBefore.appliedAtMs).toBeGreaterThan(0);

			await db.close();

			const UsersV3 = createUsersV3Table();

			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [UsersV3],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedDb,
				UsersV3.name,
			);

			expect(metaAfter.version).toBe(MIN_TABLE_VERSION + 4);
			expect(metaAfter.appliedAtMs).toBeGreaterThanOrEqual(
				metaBefore.appliedAtMs,
			);
		});
	});

	const createDefaultUserV1SeedRows = () =>
		[
			{
				age: 30,
				createdOn: new Date("2025-10-6"),
				email: "alice@example.com",
				id: 1,
				name: "alice",
				profileImage: null,
			},
			{
				age: 40,
				createdOn: new Date("2023-10-6"),
				email: "bob@example.com",
				id: 2,
				name: "bob",
				profileImage: null,
			},
		] as const satisfies ReadonlyArray<UsersV1>;

	const createDbThenSeedUsersV1ThenClose = async (
		rows: ReadonlyArray<UsersV1> = createDefaultUserV1SeedRows(),
		dbName: string,
	) => {
		const UsersV1 = createUsersV1Table();
		const db = await createDatabase({
			driver,
			name: dbName,
			tables: [UsersV1],
		});

		await seedRows(db, UsersV1, ...rows);

		await db.close();
	};

	describe("addColumn", () => {
		it("applies a static backfill to every existing row", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("role", string(), "user"),
			);
			const db = await createDatabase({
				driver,
				name,
				tables: [UsersV2],
			});

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({ ...row, role: "user" })),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					role: UsersV2.columns.role["~onInsert"]("user"),
				})),
			);
		});

		it("applies a callback backfill that sees the decoded source row", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("upper", string(), (sourceRow) =>
					sourceRow.name.toUpperCase(),
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					upper: row.name.toUpperCase(),
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					upper: UsersV2.columns.name["~onInsert"](row.name.toUpperCase()),
				})),
			);
		});

		it("sequentially-applied ops can rely on changes from preceding migrations", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.addColumn("a", number(), 1))
				.migrate((migrator) =>
					migrator.addColumn("b", number(), (sourceRow) => sourceRow.a + 1),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					a: 1,
					b: 1 + 1,
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					a: UsersV2.columns.a["~onInsert"](1),
					b: UsersV2.columns.b["~onInsert"](1 + 1),
				})),
			);
		});

		it("stores the raw userland value for a non-indexable bigint column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("score", bigint(), 3n),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });
			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					score: 3n,
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					score: UsersV2.columns.score["~onInsert"](3n),
				})),
			);
		});

		it("stores the raw userland value for a non-indexable boolean column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("active", boolean(), true),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });
			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					active: true,
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					active: UsersV2.columns.active["~onInsert"](true),
				})),
			);
		});

		it("stores an encoded value for an indexable bigint column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("score", bigint({ indexable: true }), 3n),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });
			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).not.toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					score: 3n,
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					score: UsersV2.columns.score["~onInsert"](3n),
				})),
			);
		});

		it("stores an encoded value for an indexable boolean column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("isActive", boolean({ indexable: true }), true),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });
			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).not.toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					isActive: true,
				})),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					isActive: UsersV2.columns.isActive["~onInsert"](true),
				})),
			);
		});

		it("does not store anything for a computed column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn(
					"shout",
					string().computed((builder) =>
						builder
							.from(UsersV1.columns.name)
							.map((name) => `${name} shouted!`),
					),
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			// The internal rows aren't altered
			expect(rows).toStrictEqual(createDefaultUserV1SeedRows());
		});

		it("stores a literal null for a nullable column with a null backfill", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("nickname", string().nullable(), null),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					nickname: null,
				})),
			);
		});

		it("evaluates a callback backfill per row", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			let calls = 0;

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("seed", number(), () => ++calls),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<unknown> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(calls).toBe(rows.length);
			let calls2 = 0;
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					seed: ++calls2,
				})),
			);
		});

		it("throws when a column with the same name already exists in an existing row", async () => {
			const name = getDbName();
			// The V1 table has a "name" column; seeding then adding a column with the same name should throw
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("name" as string, string(), "overwrite"),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("fails when adding a unique index and duplicate backfill values in the same migration", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(
				[
					...createDefaultUserV1SeedRows(),
					{
						age: 30,
						createdOn: new Date(),
						// Duplicate email
						email: createDefaultUserV1SeedRows()[1].email,
						id: 4,
						name: "Bob",
						profileImage: null,
					},
				],
				name,
			);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("throws when adding a required column with no backfill", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error
				migrator.addColumn("required", string()),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("runs column validators on the backfilled value", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn(
					"code",
					string().validate((val) => val.length >= 3),
					"ab",
				),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("asserts key presence rather than column order for the appended column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("role", string(), "user"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows = await queryTable(db, UsersV2, (table) => table.getAll());

			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
			expect(
				rows.every((row) => "role" in row && row.role === "user"),
			).toBeTrue();
		});

		it("runs backfills against the schema state at op time, before a later drop purges the source column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// The `upper` backfill reads `name`; `name` is dropped in a later migration. Operations execute in declared order against a frozen per-op column record, so the backfill still sees `name` before the purge.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("upper", string(), (sourceRow) =>
						sourceRow.name.toUpperCase(),
					),
				)
				.migrate((migrator) => migrator.dropColumn("name"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					upper: name.toUpperCase(),
				})),
			);
			expect(rows.every((row) => !("name" in row))).toBeTrue();
		});
	});

	describe("dropColumn", () => {
		it("physically removes the key from every row", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.dropColumn("profileImage"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			// The key is literally gone (purged), not nulled or made invisible
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ profileImage, ...row }) => row),
			);
			expect(rows.every((row) => !("profileImage" in row))).toBeTrue();
		});

		it("drops multiple columns in a single op", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.dropColumn("name", "age"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, age, ...row }) => row),
			);
			expect(
				rows.every((row) => !("name" in row) && !("age" in row)),
			).toBeTrue();
		});

		it("auto-drops secondary indexes referencing the dropped column", async () => {
			const name = getDbName();
			// V1 has `index().on(name)`
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();

			const nameIndex = UsersV1.skMap.get("name_index").name;

			const dbForUsersV1 = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const oldIndexes = await listIndexes(dbForUsersV1, UsersV1.name);

			expect(oldIndexes).toContain(nameIndex);

			await dbForUsersV1.close();

			// Drop the name column, which should also implicitly drop the related index
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					// Add a new index before dropping so we can check that an unrelated index remains
					.addIndex((cols, { uniq }) => [uniq().on(cols.email)])

					.dropColumn("name"),
			);

			const dbForUsersV2 = await createDatabase({
				driver,
				name,
				tables: [UsersV2],
			});

			const emailIndex = UsersV2.skMap.get("Users_email_unique_idx").name;

			const newIndexes = await listIndexes(dbForUsersV2, UsersV2.name);

			expect(newIndexes).not.toContain(nameIndex);
			expect(newIndexes).toContain(emailIndex);
		});

		it("auto-drops unique / multiEntry / composite indexes referencing the dropped column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// V2: add the extra indexes in a first migration, then drop a column in a second
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator
						.addColumn("tags", array<string>(), [])
						.addIndex(({ name, tags, age }, { uniq, multiEntry, idx }) => [
							uniq("Composite Unique Index with Tags").on(name, tags),
							idx("Regular Index with Tags").on(tags),
							idx("Composite Regular Index with Name").on(age, name),
							multiEntry("Multi Entry Index with Tags").on(tags),
						]),
				)
				.migrate((migrator) => migrator.dropColumn("tags"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexes = await listIndexes(db, UsersV2.name);

			// Indexes related to the "tags" column should be gone
			expect(indexes).not.toContainAnyValues([
				"Multi Entry Index with Tags",
				"Regular Index with Tags",
				"Composite Unique Index with Tags",
			]);

			// Indexes unrelated to the "tags" column should remain
			expect(indexes).toContain("Composite Regular Index with Name");
		});

		it("runs backfills against the schema state at op time, before a later drop purges the source column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// The `upper` backfill reads `name`; `name` is dropped in a later
			// migration. Ops execute in declared order against a frozen per-op
			// column record, so the backfill still sees `name` before the purge.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("upper", string(), (sourceRow) =>
						sourceRow.name.toUpperCase(),
					),
				)
				.migrate((migrator) => migrator.dropColumn("name"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					upper: name.toUpperCase(),
				})),
			);
			expect(rows.every((row) => !("name" in row))).toBeTrue();
		});
	});

	describe("renameColumn", () => {
		it("moves the stored value to the new key on every row, removing the old key", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.renameColumn("name", "fullName"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					fullName: name,
				})),
			);
			expect(
				rows.every((row) => !("name" in row) && "fullName" in row),
			).toBeTrue();
		});

		it("moves null values but leaves truly-absent keys absent", async () => {
			const name = getDbName();
			// carol has no `profileImage` key at all; alice & bob have `null`
			await createDbThenSeedUsersV1ThenClose(
				[
					...createDefaultUserV1SeedRows(),
					{
						age: 30,
						createdOn: new Date("2021-1-1"),
						email: "carol@example.com",
						id: 3,
						name: "carol",
					} as UsersV1,
				],
				name,
			);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.renameColumn("profileImage", "avatar"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows = await queryTable(db, UsersV2, (table) => table.getAll());

			const byId = (id: number) => rows.find((row) => row.id === id);

			// The old key is gone from every row...
			expect(rows.every((row) => !("profileImage" in row))).toBeTrue();
			// ...a present `null` moves to the new key...
			expect(byId(1)).toMatchObject({ avatar: null });
			expect(byId(createDefaultUserV1SeedRows().length)).toMatchObject({
				avatar: null,
			});
			// ...but the absent key stays absent (no new key, no undefined)
			expect(byId(3)).toBeDefined();
			expect("avatar" in (byId(3) ?? {})).toBeFalse();
		});

		it("rewires every index referencing the renamed column while keeping the index name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// V1 has index().on(name) → name_index; add a composite index in  a first migration, then rename `name` in a second.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addIndex(({ name, age }, { idx }) => [idx().on(name, age)]),
				)
				.migrate((migrator) => migrator.renameColumn("name", "fullName"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const nameIndex = UsersV2.skMap.get("name_index").name;
			const nameAgeIndex = UsersV2.skMap.get("Users_name_age_idx").name;

			// Index names are preserved
			const indexNames = await listIndexes(db, UsersV2.name);
			expect(indexNames).toContainAllValues([nameIndex, nameAgeIndex]);

			// The table's key map now points at the renamed column
			expect(UsersV2.keysFor("fullName")).toHaveLength(
				createDefaultUserV1SeedRows().length,
			);
			expect(UsersV2.keysFor("name")).toHaveLength(0);

			// Both indexes are still queryable with the migrated rows
			const viaSingle = await queryTable(db, UsersV2, (table) =>
				table.index(nameIndex).getAll(),
			);
			const viaComposite = await queryTable(db, UsersV2, (table) =>
				table.index(nameAgeIndex).getAll(),
			);
			expect(viaSingle).toHaveLength(createDefaultUserV1SeedRows().length);
			expect(viaComposite).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("throws when renaming onto an existing column name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Bypass the type-level guard to hit the executor's runtime check
				migrator.renameColumn("name", "age"),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("no-ops on a self-rename (old name === new name)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Type-level guard rejects old === new;
				migrator.renameColumn("name", "name"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			// Data untouched...
			expect(rows).toStrictEqual(createDefaultUserV1SeedRows());
			// ...and the index is untouched too
			expect(await listIndexes(db, UsersV2.name)).toContainAllValues([
				...mapIterable(UsersV2.skMap.values(), (idx) => idx.name),
			]);
		});

		it("lets a later migration add an index on the renamed column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.renameColumn("name", "fullName"))
				.migrate((migrator) =>
					migrator.addIndex(({ fullName }, { idx }) => [idx().on(fullName)]),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const fullNameIndex = UsersV2.skMap.get("Users_fullName_idx").name;

			const indexNames = await listIndexes(db, UsersV2.name);
			expect(indexNames).toContain(fullNameIndex);

			const rows = await queryTable(db, UsersV2, (table) =>
				table.index(fullNameIndex).getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
			expect(rows.every((row) => "fullName" in row)).toBeTrue();
		});
	});

	describe("renameIndex", () => {
		it("renames the index in storage and in-memory skMap (drop + recreate)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.renameIndex("name_index", "Users_fullName_idx"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexNames = await listIndexes(db, UsersV2.name);

			// Storage indexes: old gone, new present
			expect(indexNames).not.toContain("name_index");
			expect(indexNames).toContain("Users_fullName_idx");

			// In-memory index map: name updated, same column-likes
			expect(UsersV2.skMap.has("name_index")).toBeFalse();
			expect(UsersV2.skMap.get("Users_fullName_idx")?.name).toBe(
				createIdxName("Users_fullName_idx"),
			);
			expect(
				UsersV2.skMap
					.get("Users_fullName_idx")
					?.columnLikes.map((cl) => getColumnFromColumnLike(cl).name),
			).toStrictEqual(["name"]);

			// And the recreated index is queryable with the same rows
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("Users_fullName_idx").getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("throws when renaming onto an existing index name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Delibrately overwrite an existing index
				migrator
					.addIndex(({ email }, { uniq }) => [uniq().on(email)])
					.renameIndex("name_index", "Users_email_unique_idx"),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("no-ops on a self-rename (old name === new name)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Delibrately overwrite an existing index
				migrator.renameIndex("name_index", "name_index"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			// Storage unchanged; skMap unchanged; rows unchanged
			expect(await listIndexes(db, UsersV2.name)).toContain("name_index");
			expect(UsersV2.skMap.has("name_index")).toBeTrue();

			const rows = await queryTable(db, UsersV2, (table) => table.getAll());
			expect(rows).toStrictEqual(createDefaultUserV1SeedRows());
		});

		it("does not change any row or column values", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.renameIndex("name_index", "Users_fullName_idx"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows = await queryTable(db, UsersV2, (table) => table.getAll());
			expect(rows).toStrictEqual(createDefaultUserV1SeedRows());
		});

		it("preserves unique / multiEntry / composite options on rename", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Extend V1 with a unique composite + a multiEntry in a prior migration, then rename BOTH in a later one; verify options survive.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator
						.addColumn("tags", array<string>(), ["a"])
						.addIndex(({ name, email, tags }, { uniq, multiEntry }) => [
							uniq("uniq_old").on(name, email),
							multiEntry("multi_old").on(tags),
						]),
				)
				.migrate((migrator) =>
					migrator
						.renameIndex("uniq_old", "uniq_new")
						.renameIndex("multi_old", "multi_new"),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexNames = await listIndexes(db, UsersV2.name);
			expect(indexNames).toContain("uniq_new");
			expect(indexNames).toContain("multi_new");
			expect(indexNames).not.toContain("uniq_old");
			expect(indexNames).not.toContain("multi_old");

			// The unique composite is still unique and queryable
			const uniqRows = await queryTable(db, UsersV2, (table) =>
				table.index("uniq_new").getAll(),
			);
			expect(uniqRows).toHaveLength(createDefaultUserV1SeedRows().length);

			// The multi-entry is still multi-entry (per-element index entries)
			const multiRows = await queryTable(db, UsersV2, (table) =>
				table.index("multi_new").getAll(),
			);
			expect(multiRows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("lets a later migration add an index under the new name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.renameIndex("name_index", "Users_fullName_idx"),
				)
				.migrate((migrator) =>
					migrator.addIndex(({ name }, { idx }) => [
						idx("Users_byname_idx").on(name),
					]),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexNames = await listIndexes(db, UsersV2.name);
			expect(indexNames).toContain("Users_fullName_idx");
			expect(indexNames).toContain("Users_byname_idx");
		});
	});

	describe("alterColumn", () => {
		it("re-encodes column data via the new codec on a type change and drops the index (to a bigint column)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.alterColumn("name", bigint({ indexable: true }), (oldName) =>
					BigInt(oldName.length),
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: Readonly<object> = await queryTable(db, UsersV2, (table) =>
				table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					name: UsersV2.columns.name["~onInsert"](BigInt(name.length)),
				})),
			);
			expect(rows).not.toStrictEqual(createDefaultUserV1SeedRows());

			// The index on the altered column is dropped and NOT recreated
			expect(await listIndexes(db, UsersV2.name)).not.toContain("name_index");
			expect(UsersV2.keysFor("name")).toHaveLength(0);
		});

		it("re-encodes column data via the new codec on a type change and drops the index (to a boolean column)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.alterColumn(
					"name",
					boolean({ indexable: true }),
					(old) => old === "alice",
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: Readonly<object> = await queryTable(db, UsersV2, (table) =>
				table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					name: UsersV2.columns.name["~onInsert"](name === "alice"),
				})),
			);
			expect(rows).not.toStrictEqual(createDefaultUserV1SeedRows());

			// The index on the altered column is dropped and NOT recreated
			expect(await listIndexes(db, UsersV2.name)).not.toContain("name_index");
			expect(UsersV2.keysFor("name")).toHaveLength(0);
		});

		it("keeps the index when the columns are of same type with the new one still being indexable", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.alterColumn("name", string().default("foo"), (n) =>
					n.toUpperCase(),
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			// Index survives and is queryable, with identical row data
			expect(await listIndexes(db, UsersV2.name)).toContain("name_index");
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("name_index").getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("drops the index when the codec is removed (bigint column)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("big", bigint({ indexable: true }), 3n),
				)
				.migrate((migrator) =>
					migrator.addIndex(({ big }, { idx }) => [
						idx("Users_big_idx").on(big),
					]),
				)
				.migrate((migrator) => migrator.alterColumn("big", bigint()));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			// Index on the now-raw bigint is gone
			expect(await listIndexes(db, UsersV2.name)).not.toContain(
				"Users_big_idx",
			);
			// The value is stored raw now (bigint, not the encoded tuple)
			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({ ...row, big: 3n })),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					big: UsersV2.columns.big["~onInsert"](3n),
				})),
			);
		});

		it("drops and recreates the index on a same-type transform which should be observable via unique-index collision", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
				)
				.migrate((migrator) =>
					migrator.alterColumn("email", string(), () => "dupe@example.com"),
				);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("discards the old stored value when altering to a computed column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.alterColumn(
					"name",
					string().computed((b) =>
						b.from(UsersV1.columns.age).map((n) => String(n)),
					),
				),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => row),
			);

			// Computed columns aren't indexable so the index should be dropped
			expect(await listIndexes(db, UsersV2.name)).not.toContain("name_index");
		});

		it("passes the decoded old value to the transform and re-encodes with the new codec", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			let received: unknown;
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("flag", boolean({ indexable: true }), true),
				)
				.migrate((migrator) =>
					migrator.alterColumn("flag", string(), (old) => {
						received = old;
						return String(old);
					}),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(received).toBe(true);
			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({ ...row, flag: "true" })),
			);
		});

		it("leaves a nullability-only change's index and data intact", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.alterColumn("name", string().nullable(), (n) => n),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain("name_index");
			const rows = await queryTable(db, UsersV2, (table) => table.getAll());
			expect(rows).toStrictEqual(createDefaultUserV1SeedRows());
		});

		it("throws MigrationError when altering a non-existent column", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Bypass the type-level guard to hit the executor's runtime missing-column check
				migrator.alterColumn("nonexistent", string()),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});
	});

	describe("addIndex", () => {
		it("indexes a backfilled column added in a later migration", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("otherId", string(), () => getRandomUuid())
					.addIndex(({ otherId }, { uniq }) => [
						uniq("other_unique_id").on(otherId),
					]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexName = UsersV2.skMap.get("other_unique_id").name;

			// Index exists in storage...
			expect(await listIndexes(db, UsersV2.name)).toContain(indexName);
			// ...and the backfilled rows are queryable through it
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index(indexName).getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("indexes pre-existing rows when added without a prior addColumn", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ name }, { idx }) => [
					idx("Users_by_name_idx").on(name),
				]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain(
				"Users_by_name_idx",
			);
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("Users_by_name_idx").getAll(),
			);
			expect(rows).toStrictEqual([...createDefaultUserV1SeedRows()]);
		});

		it("throws when adding an index whose name collides with an existing one", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// V1 already declares `name_index`
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Type-level duplicate guard
				migrator.addIndex(({ name }, { idx }) => [idx("name_index").on(name)]),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("throws when the same auto-generated name is added twice in one migration", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Two addIndex ops over the same column(s) produce the same generated name
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Type-level duplicate guard
				migrator
					.addIndex(({ name }, { idx }) => [idx().on(name)])
					.addIndex(({ name }, { idx }) => [idx().on(name)]),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("throws when a primary-key builder is passed to addIndex", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error PK in a migration addIndex is forbidden
				migrator.addIndex(({ id }, { pk }) => [pk().on(id)]),
			);

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("rejects a computed / non-indexable column in addIndex", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn(
						"shout",
						string().computed((b) =>
							b.from(UsersV1.columns.name).map((n) => `${n}!`),
						),
					),
				)
				.migrate((migrator) =>
					//@ts-expect-error Computed columns aren't indexable
					migrator.addIndex(({ shout }, { idx }) => [idx().on(shout)]),
				);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);
		});

		it("supports a column-like with keyPath (nested path)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("meta", json<{ foo: string }>(), { foo: "uwaaaaa" })
					.addIndex(({ meta }, { idx }) => [
						idx("Users_meta_foo_idx").on(meta.keyPath("foo")),
					]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain(
				"Users_meta_foo_idx",
			);
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("Users_meta_foo_idx").getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("uses the new column name after a prior rename in the chain", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.renameColumn("name", "fullName"))
				.migrate((migrator) =>
					migrator.addIndex(({ fullName }, { idx }) => [
						idx("Users_fullName_idx").on(fullName),
					]),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain(
				"Users_fullName_idx",
			);
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("Users_fullName_idx").getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});

		it("fully specifies unique / multiEntry / composite at build", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("tags", array<string>(), ["a"])
					.addIndex(({ email, age, name, tags }, { uniq, idx, multiEntry }) => [
						uniq("uniq_email").on(email),
						idx("idx_age_name").on(age, name),
						multiEntry("multi_tags").on(tags),
					]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const indexNames = await listIndexes(db, UsersV2.name);
			expect(indexNames).toContain("uniq_email");
			expect(indexNames).toContain("idx_age_name");
			expect(indexNames).toContain("multi_tags");

			// All three are queryable and resolve the expected rows
			const [uniqRows, compRows, multiRows] = await Promise.all([
				queryTable(db, UsersV2, (t) => t.index("uniq_email").getAll()),
				queryTable(db, UsersV2, (t) => t.index("idx_age_name").getAll()),
				queryTable(db, UsersV2, (t) => t.index("multi_tags").getAll()),
			]);
			expect(uniqRows).toHaveLength(createDefaultUserV1SeedRows().length);
			expect(compRows).toHaveLength(createDefaultUserV1SeedRows().length);
			expect(multiRows).toHaveLength(createDefaultUserV1SeedRows().length);
		});
	});

	describe("dropIndex", () => {
		it("removes the index from storage and the in-memory skMap", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// V1 has `name_index`; add a unique index in a prior migration, then drop ONLY the unique one.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addIndex(({ email }, { uniq }) => [
						uniq("email_idx").on(email),
					]),
				)
				.migrate((migrator) => migrator.dropIndex("email_idx"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			// Storage: unique index gone, name_index untouched
			expect(await listIndexes(db, UsersV2.name)).toContain("name_index");
			expect(await listIndexes(db, UsersV2.name)).not.toContain("email_idx");

			// In-memory skMap: unique index gone, name_index untouched
			expect(UsersV2.skMap.has("email_idx")).toBeFalse();
			expect(UsersV2.skMap.has("name_index")).toBeTrue();
		});

		it("silently no-ops when dropping a nonexistent index name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();

			const dbBeforeMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const storageIndexesBeforeMigration = await listIndexes(
				dbBeforeMigration,
				UsersV1.name,
			);
			const inMemoryIndexesBeforeMigration = [...UsersV1.skMap.keys()];

			await dbBeforeMigration.close();

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				//@ts-expect-error Forcefully drop a non-existent index
				migrator.dropIndex("does_not_exist"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const storageIndexesAfterMigration = await listIndexes(db, UsersV2.name);
			const inMemoryIndexesAfterMigration: ReadonlyArray<string> = [
				...UsersV2.skMap.keys(),
			];

			// Existing indexes untouched
			expect(storageIndexesAfterMigration).toStrictEqual(
				storageIndexesBeforeMigration,
			);
			expect(inMemoryIndexesAfterMigration).toStrictEqual(
				inMemoryIndexesBeforeMigration,
			);
		});

		it("nets to no-op when addIndex(X) then dropIndex(X) in one chain", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Both operations "cancel" each other out, leaving the index absent.
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addIndex(({ email }, { uniq }) => [uniq().on(email)])
					.dropIndex("Users_email_unique_idx"),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).not.toContain(
				"Users_email_unique_idx",
			);
			expect(UsersV2.skMap.has("Users_email_unique_idx")).toBeFalse();
		});

		it("dropIndex(X) then addIndex(X) in one chain leaves X present", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Reverse order, add AFTER drop, leaves the index present.
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					//@ts-expect-error Bypass the type-level guard to drop nonexistent index
					.dropIndex("Users_email_unique_idx")
					.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain(
				"Users_email_unique_idx",
			);
			expect(UsersV2.skMap.has("Users_email_unique_idx")).toBeTrue();
		});

		it("lets a later migration re-add an index under the dropped name", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.dropIndex("name_index"))
				.migrate((migrator) =>
					migrator.addIndex(({ name }, { idx }) => [
						idx("name_index").on(name),
					]),
				);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			expect(await listIndexes(db, UsersV2.name)).toContain("name_index");
			expect(UsersV2.skMap.has("name_index")).toBeTrue();
			// ...and it's queryable again
			const rows = await queryTable(db, UsersV2, (table) =>
				table.index("name_index").getAll(),
			);
			expect(rows).toHaveLength(createDefaultUserV1SeedRows().length);
		});
	});

	describe("Ordering & Atomicity", () => {
		const createUsersV1WithUniqueEmailTable = (
			options?: DrizzlidbTableOptions,
		) =>
			createTable(
				"Users",
				{
					age: number(),
					createdOn: date().defaultNow(),
					email: email(),
					id: serial(),
					name: string(),
					profileImage: blob<File>().nullable(),
				},
				({ id, name, email }, { pk, index, uniq }) => [
					pk().on(id),
					index("name_index").on(name),
					uniq("email_unique_idx").on(email),
				],
				options,
			);

		it("runs the whole migration batch in one upgrade transaction (failure rolls back everything)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();

			const dbBeforeMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsBeforeMigration = await queryTable(
				dbBeforeMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesBeforeMigration = await listIndexes(
				dbBeforeMigration,
				UsersV1.name,
			);

			await dbBeforeMigration.close();

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("role", string(), "user")
					.addIndex(({ role }, { uniq }) => [uniq().on(role)]),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);

			const dbAfterFailedMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsAfterFailedMigration = await queryTable(
				dbAfterFailedMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesAfterFailedMigration = await listIndexes(
				dbAfterFailedMigration,
				UsersV1.name,
			);

			expect(rowsAfterFailedMigration).toStrictEqual(rowsBeforeMigration);
			expect(indexesAfterFailedMigration).toStrictEqual(indexesBeforeMigration);
		});

		it("drops affected indexes before the row pass, avoiding transient unique violations", async () => {
			const name = getDbName();
			const UsersV1 = createUsersV1WithUniqueEmailTable();
			const db = await createDatabase({ driver, name, tables: [UsersV1] });

			await seedRows(db, UsersV1, ...createDefaultUserV1SeedRows());

			await db.close();

			const UsersV2 = createUsersV1WithUniqueEmailTable()
				.migrate((migrator) =>
					migrator.alterColumn("email", string(), () => "dupe@example.com"),
				)
				// Explictly drop the unique index. Since index drops are performed before data migration, this avoids a transient unique violation during the row pass.
				.migrate((migrator) => migrator.dropIndex("email_unique_idx"));

			const dbAfterMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV2],
			});

			const rowsAfterMigration = await queryTable(
				dbAfterMigration,
				UsersV2,
				(table) => table.getAll(),
			);

			expect(rowsAfterMigration).toStrictEqual(
				createDefaultUserV1SeedRows().map((row) => ({
					...row,
					email: "dupe@example.com",
				})),
			);
			expect(await listIndexes(dbAfterMigration, UsersV2.name)).not.toContain(
				"email_unique_idx",
			);
		});

		it("runs per-row ops against the schema snapshot captured per-op", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// addColumn("upper", cb reading name) runs BEFORE the later
			// dropColumn("name") — the callback's snapshot still has `name`.
			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator.addColumn("upper", string(), (sourceRow) =>
						sourceRow.name.toUpperCase(),
					),
				)
				.migrate((migrator) => migrator.dropColumn("name"));

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const rows: ReadonlyArray<object> = await queryTable(
				db,
				UsersV2,
				(table) => table.getAll(),
			);

			// The backfill saw `name` before the drop purged it
			expect(rows).toStrictEqual(
				createDefaultUserV1SeedRows().map(({ name, ...row }) => ({
					...row,
					upper: name.toUpperCase(),
				})),
			);
			expect(rows.every((row) => !("name" in row))).toBeTrue();
		});

		it("applies rows sequentially and aborts the whole upgrade on the first failing row", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const UsersV1 = createUsersV1Table();

			const dbBeforeMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsBeforeMigration = await queryTable(
				dbBeforeMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesBeforeMigration = await listIndexes(
				dbBeforeMigration,
				UsersV1.name,
			);

			await dbBeforeMigration.close();

			// alice (age 30) backfills "abc" (passes the validator); bob (age 40)
			// backfills "ab" → the validator rejects it → the row write throws
			// → the whole upgrade aborts.
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn(
					"code",
					string().validate((val) => val.length >= 3),
					(sourceRow) => (sourceRow.age > 35 ? "ab" : "abc"),
				),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);

			const dbAfterFailedMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsAfterFailedMigration = await queryTable(
				dbAfterFailedMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesAfterFailedMigration = await listIndexes(
				dbAfterFailedMigration,
				UsersV1.name,
			);

			expect(rowsAfterFailedMigration).toStrictEqual(rowsBeforeMigration);
			expect(indexesAfterFailedMigration).toStrictEqual(indexesBeforeMigration);
		});

		it("aborts the whole upgrade when index creation fails on pre-existing duplicates", async () => {
			const name = getDbName();
			// Seed 3 rows; the THIRD duplicates the first's email. The unique index is backfilled after the row pass → duplicates trip it.
			await createDbThenSeedUsersV1ThenClose(
				[
					...createDefaultUserV1SeedRows(),
					{ ...createDefaultUserV1SeedRows()[0], id: 3 },
				],
				name,
			);

			const UsersV1 = createUsersV1Table();

			const dbBeforeMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsBeforeMigration = await queryTable(
				dbBeforeMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesBeforeMigration = await listIndexes(
				dbBeforeMigration,
				UsersV1.name,
			);

			await dbBeforeMigration.close();

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [UsersV2] }),
			);

			const dbAfterFailedMigration = await createDatabase({
				driver,
				name,
				tables: [UsersV1],
			});

			const rowsAfterFailedMigration = await queryTable(
				dbAfterFailedMigration,
				UsersV1,
				(table) => table.getAll(),
			);
			const indexesAfterFailedMigration = await listIndexes(
				dbAfterFailedMigration,
				UsersV1.name,
			);

			expect(rowsAfterFailedMigration).toStrictEqual(rowsBeforeMigration);
			expect(indexesAfterFailedMigration).toStrictEqual(indexesBeforeMigration);
		});

		it("rolls back ALL tables' migration work in one upgrade transaction when any single table fails", async () => {
			// Users gets a duplicate email (trips its unique-index backfill);
			// Posts' migration would succeed. One upgrade transaction spans both.
			const dbName = getDbName();

			const seedDb = await createDatabase({
				driver,
				name: dbName,
				tables: [createUsersV1Table(), createPostsV1Table()],
			});

			await seedRows(
				seedDb,
				createUsersV1Table(),
				...createDefaultUserV1SeedRows(),
				// Duplicate email — trips the unique-index backfill
				{ ...createDefaultUserV1SeedRows()[0], id: 3 },
			);

			await seedDb.close();

			const baselineDb = await createDatabase({
				driver,
				name: dbName,
				tables: [createUsersV1Table(), createPostsV1Table()],
			});

			const usersRowsBefore = await queryTable(
				baselineDb,
				createUsersV1Table(),
				(table) => table.getAll(),
			);
			const postsIndexesBefore = await listIndexes(baselineDb, "Posts");
			const allMetaBefore = await getAllTableMetadata(baselineDb);

			await baselineDb.close();

			const FailingUsers = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
			);
			const FinePosts = createPostsV1Table().migrate((migrator) =>
				migrator.renameIndex("Posts_createdOn_idx", "createdOnIndex"),
			);

			await expectToThrowAdapterError(() =>
				createDatabase({
					driver,
					name: dbName,
					tables: [FailingUsers, FinePosts],
				}),
			);

			// Nothing may have leaked through from the aborted upgrade
			const reopenedDb = await createDatabase({
				driver,
				name: dbName,
				tables: [createUsersV1Table(), createPostsV1Table()],
			});

			expect(
				await queryTable(reopenedDb, createUsersV1Table(), (table) =>
					table.getAll(),
				),
			).toStrictEqual(usersRowsBefore);
			expect(await listIndexes(reopenedDb, "Posts")).toStrictEqual(
				postsIndexesBefore,
			);

			const allMetaAfter = await getAllTableMetadata(reopenedDb);
			expect(
				allMetaAfter.map((meta) => [meta.name, meta.version]).sort(),
			).toEqual(allMetaBefore.map((meta) => [meta.name, meta.version]).sort());

			await reopenedDb.close();
		});

		it("leaves persisted metadata untouched after a failed migration run", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Persist a verified 1-migration chain
			const createUsersV2 = () =>
				createUsersV1Table().migrate((migrator) =>
					migrator.addColumn("role", string(), "user"),
				);
			const db = await createDatabase({
				driver,
				name,
				tables: [createUsersV2()],
			});
			const metaBefore = await getRequiredTableMetadata(db, "Users");

			await db.close();

			const FailingUsersV3 = createUsersV2().migrate((migrator) =>
				migrator.addIndex(({ name }, { uniq }) => [uniq().on(name)]),
			);

			// Add a duplicate `name` (same name, new id) so the unique index backfill collides
			const seedingDb = await createDatabase({
				driver,
				name,
				tables: [createUsersV2()],
			});
			await seedRows(seedingDb, createUsersV2(), {
				...createDefaultUserV1SeedRows()[0],
				id: 3,
				role: "user",
			} as never);
			await seedingDb.close();

			await expectToThrowAdapterError(() =>
				createDatabase({ driver, name, tables: [FailingUsersV3] }),
			);

			// The aborted run must not bump version, append hashes, or refresh appliedAtMs
			const reopenedDb = await createDatabase({
				driver,
				name,
				tables: [createUsersV2()],
			});
			const metaAfter = await getRequiredTableMetadata(reopenedDb, "Users");

			expect(metaAfter.version).toBe(metaBefore.version);
			expect(metaAfter.migrationHashes).toStrictEqual(
				metaBefore.migrationHashes,
			);
			expect(metaAfter.verifyMigration).toBe(metaBefore.verifyMigration);
			expect(metaAfter.appliedAtMs).toBe(metaBefore.appliedAtMs);

			await reopenedDb.close();
		});

		it("still runs schema ops (index create/drop) on an empty table", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose([], name);

			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("role", string(), "user")
					.addIndex(({ role }, { idx }) => [idx("role_idx").on(role)]),
			);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			// No rows were touched, but the schema ops ran
			expect(await queryTable(db, UsersV2, (table) => table.getAll())).toEqual(
				[],
			);
			expect(await listIndexes(db, UsersV2.name)).toContain("role_idx");
		});

		it("produces the same final schema and rows when operations are batched or split across migrations", async () => {
			const seedAndClose = async (dbName: string) => {
				const usersV1 = createUsersV1Table();
				const db = await createDatabase({
					driver,
					name: dbName,
					tables: [usersV1],
				});

				await seedRows(db, usersV1, ...createDefaultUserV1SeedRows());
				await db.close();
			};

			const batchedDbName = "Ordering & Atomicity batched";
			const splitDbName = "Ordering & Atomicity split";

			await seedAndClose(batchedDbName);

			const batchedUsers = createUsersV1Table().migrate((migrator) =>
				migrator
					.addColumn("role", string(), "user")
					.addIndex(({ role }, { idx }) => [idx("role_idx").on(role)])
					.renameColumn("name", "fullName")
					.alterColumn("email", string(), (emailValue) =>
						emailValue.toLowerCase(),
					)
					.dropIndex("name_index")
					.renameIndex("role_idx", "role_index")
					.dropColumn("profileImage"),
			);

			const batchedDb = await createDatabase({
				driver,
				name: batchedDbName,
				tables: [batchedUsers],
			});

			const batchedRows = await queryTable(batchedDb, batchedUsers, (table) =>
				table.getAll(),
			);
			const batchedIndexes = await listIndexes(batchedDb, batchedUsers.name);
			const batchedMeta = await getRequiredTableMetadata(
				batchedDb,
				batchedUsers.name,
			);

			await batchedDb.close();

			await seedAndClose(splitDbName);

			const splitUsers = createUsersV1Table()
				.migrate((migrator) => migrator.addColumn("role", string(), "user"))
				.migrate((migrator) =>
					migrator.addIndex(({ role }, { idx }) => [idx("role_idx").on(role)]),
				)
				.migrate((migrator) => migrator.renameColumn("name", "fullName"))
				.migrate((migrator) =>
					migrator.alterColumn("email", string(), (emailValue) =>
						emailValue.toLowerCase(),
					),
				)
				.migrate((migrator) => migrator.dropIndex("name_index"))
				.migrate((migrator) => migrator.renameIndex("role_idx", "role_index"))
				.migrate((migrator) => migrator.dropColumn("profileImage"));

			const splitDb = await createDatabase({
				driver,
				name: splitDbName,
				tables: [splitUsers],
			});

			const splitRows = await queryTable(splitDb, splitUsers, (table) =>
				table.getAll(),
			);
			const splitIndexes = await listIndexes(splitDb, splitUsers.name);
			const splitMeta = await getRequiredTableMetadata(
				splitDb,
				splitUsers.name,
			);

			expect(batchedRows).toStrictEqual(splitRows);
			expect(batchedIndexes).toStrictEqual(splitIndexes);
			expect([...batchedUsers.skMap.keys()]).toStrictEqual([
				...splitUsers.skMap.keys(),
			]);

			expect(batchedIndexes).toStrictEqual(["role_index"]);
			expect(splitIndexes).toStrictEqual(["role_index"]);

			expect(batchedMeta.version).toBeLessThan(splitMeta.version);
			expect(batchedMeta.migrationHashes).not.toStrictEqual(
				splitMeta.migrationHashes,
			);
			expect(batchedMeta.migrationHashes).toHaveLength(1);
			expect(batchedMeta.migrationHashes[0]).toHaveLength(7);
			expect(splitMeta.migrationHashes).toHaveLength(7);
			expect(
				splitMeta.migrationHashes.every((hashes) => hashes.length === 1),
			).toBeTrue();

			await splitDb.close();
		});
	});

	describe("Hash & Verification", () => {
		const getPersistedHashesFor = (
			table: Table,
		): ReadonlyArray<MigrationHash> =>
			rehashMigrationsFromScratch({
				columnRecord_: table.columns,
				migrations_: table["~pendingMigrations"],
			});

		it("persists one hash per operation, covering the op payload and the evolving column record", async () => {
			const name = getDbName();

			const UsersV2 = createUsersV1Table()
				.migrate((migrator) =>
					migrator
						.addColumn("role", string(), "user")
						.renameColumn("name", "fullName"),
				)
				.migrate((migrator) => migrator.addColumn("isVip", boolean(), false));

			const expectedMigrationHashes = getPersistedHashesFor(UsersV2);
			// 2 migrations
			expect(expectedMigrationHashes).toHaveLength(2);
			// 2 ops in the first migration
			expect(expectedMigrationHashes[0]).toHaveLength(2);
			// 1 op in the second migration
			expect(expectedMigrationHashes[1]).toHaveLength(1);

			const db = await createDatabase({ driver, name, tables: [UsersV2] });

			const meta = await getRequiredTableMetadata(db, UsersV2.name);

			// The persisted hashes are exactly what the executor computes for the chain
			expect(meta.verifyMigration).toBeTrue();
			expect(meta.migrationHashes).toStrictEqual(expectedMigrationHashes);
		});

		it("hashes the built result of an addIndex callback, including the index name if manually set", async () => {
			const WithExplicitName1 = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [
					uniq("email_unique_idx").on(email),
				]),
			);
			const WithExplicitName2 = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [uniq("foo").on(email)]),
			);

			expect(getPersistedHashesFor(WithExplicitName1)).not.toStrictEqual(
				getPersistedHashesFor(WithExplicitName2),
			);
			expect(getPersistedHashesFor(WithExplicitName1)[0]?.[0]).toContain(
				"email_unique_idx",
			);
			expect(getPersistedHashesFor(WithExplicitName2)[0]?.[0]).toContain("foo");
		});

		it("hashes the built result of an addIndex callback, excluding the index name if auto-generated", async () => {
			const WithAutoName = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [uniq().on(email)]),
			);
			const WithExplicitName = createUsersV1Table().migrate((migrator) =>
				migrator.addIndex(({ email }, { uniq }) => [
					uniq("Users_email_unique_idx").on(email),
				]),
			);

			expect(getPersistedHashesFor(WithAutoName)).not.toStrictEqual(
				getPersistedHashesFor(WithExplicitName),
			);
			expect(getPersistedHashesFor(WithAutoName)[0]?.[0]).not.toContain(
				"Users_email_unique_idx",
			);
			expect(getPersistedHashesFor(WithExplicitName)[0]?.[0]).toContain(
				"Users_email_unique_idx",
			);
		});

		it("verifies previous migrations only, not pending ones", async () => {
			const name = getDbName();
			const createUsersV2 = () =>
				createUsersV1Table().migrate((migrator) =>
					migrator.addColumn("role", string(), "user"),
				);

			// Persist a verified 1-migration chain
			const persistOneMigration = async () => {
				const db = await createDatabase({
					driver,
					name,
					tables: [createUsersV2()],
				});
				const metaBefore = await getRequiredTableMetadata(
					db,
					createUsersV2().name,
				);
				expect(metaBefore.verifyMigration).toBeTrue();
				expect(metaBefore.migrationHashes).toStrictEqual(
					getPersistedHashesFor(createUsersV2()),
				);

				await db.close();
			};

			await persistOneMigration();

			const createUsersV3 = () =>
				createUsersV2().migrate((migrator) =>
					migrator.addColumn("isVip", boolean(), false),
				);
			const createUsersV3_1 = () =>
				createUsersV2().migrate((migrator) =>
					migrator.addColumn("isVip", boolean(), true),
				);

			expect(getPersistedHashesFor(createUsersV3())).not.toStrictEqual(
				getPersistedHashesFor(createUsersV3_1()),
			);

			const reopenedWithV3 = await createDatabase({
				driver,
				name,
				tables: [createUsersV3()],
			});

			const metaAfter = await getRequiredTableMetadata(
				reopenedWithV3,
				createUsersV3().name,
			);

			expect(metaAfter.migrationHashes).toStrictEqual(
				getPersistedHashesFor(createUsersV3()),
			);

			// Destory the db and repeat it with UserV3_1, which add a different migration. If this test completes without throwing, we can be sure that only the previous migrations were verified.
			await reopenedWithV3.destroy();

			await persistOneMigration();

			const reopenedWithV3_1 = await createDatabase({
				driver,
				name,
				tables: [createUsersV3_1()],
			});

			const metaAfterTamper = await getRequiredTableMetadata(
				reopenedWithV3_1,
				createUsersV3_1().name,
			);

			expect(metaAfterTamper.migrationHashes).toStrictEqual(
				getPersistedHashesFor(createUsersV3_1()),
			);
		});

		it("reports expected vs got plus the failing offset on a payload tamper", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			// Persist a signed migration
			const UsersV2 = createUsersV1Table().migrate((migrator) =>
				migrator.addColumn("role", string(), "user"),
			);
			const db = await createDatabase({ driver, name, tables: [UsersV2] });
			await db.close();

			const TamperedUsersV2 = createUsersV1Table()
				.migrate((migrator) => migrator.addColumn("role", number(), 1))
				// Add a new migration to trigger db upgrade
				.migrate((migrator) => migrator.addColumn("isVip", boolean(), false));

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [TamperedUsersV2] }),
			).then((err) => {
				const migrationError = DrizzlidbError.toErr(err.cause);

				// This might be a tad fragile :p
				expect(migrationError.message).toContain("hash mismatch");
				expect(migrationError.message).toContain("expected '");
				expect(migrationError.message).toContain("got '");
				expect(migrationError.message).toContain("offset '");
			});
		});

		it("throws when a persisted migration hash is corrupted between opens", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const createUsersV2 = () =>
				createUsersV1Table().migrate((migrator) =>
					migrator.addColumn("role", string(), "user"),
				);
			const dbToCorrupt = await createDatabase({
				driver,
				name,
				tables: [createUsersV2()],
			});
			const metaBefore = await getRequiredTableMetadata(
				dbToCorrupt,
				createUsersV2().name,
			);

			const corruptedHashes = metaBefore.migrationHashes.map(
				([operationHash, ...rest]) => [
					// A single corruption of any kind should be enough to trigger the verification failure
					`${operationHash?.concat("X")}` as MigrationOperationHash,
					...rest,
				],
			);

			await setTableMetadata(dbToCorrupt, {
				...metaBefore,
				migrationHashes: corruptedHashes,
			});

			await dbToCorrupt.close();

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({
					driver,
					name,
					tables: [
						createUsersV2().migrate((migrator) =>
							// Bump migration count to trigger the verification check, which will fail on the corrupted hash
							migrator.addColumn("role2", string(), "user"),
						),
					],
				}),
			);
		});

		it("rejects a changed overall migration count (added or removed)", async () => {
			const name = getDbName();
			await createDbThenSeedUsersV1ThenClose(undefined, name);

			const createUsersV2 = () =>
				createUsersV1Table().migrate((migrator) =>
					migrator.addColumn("a", number(), 1),
				);
			let db = await createDatabase({
				driver,
				name,
				tables: [createUsersV2()],
			});
			await db.close();

			await expectToThrowAdapterError(() =>
				createDatabase({
					driver,
					name,
					tables: [createUsersV1Table()],
				}),
			);

			db = await createDatabase({ driver, name, tables: [createUsersV2()] });
			await db.close();

			const UsersV3 = createUsersV1Table()
				// Add "a" again, but with a different default value
				.migrate((migrator) => migrator.addColumn("a", number(), 2))
				.migrate((migrator) => migrator.addColumn("b", number(), 1));

			await expectToThrowAdapterAndMigrationError(() =>
				createDatabase({ driver, name, tables: [UsersV3] }),
			);
		});
	});
});
