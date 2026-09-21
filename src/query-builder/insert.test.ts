import { describe, expect, it } from "bun:test";
import { IdbStorageDriver } from "@/adapter/idb";
import { date, email, number, serial, string } from "@/column";
import { createDatabase, type DrizzlidbDatabase } from "@/database";
import { DrizzlidbErrorCodeEnum } from "@/error";
import {
	expectToThrowDrizzlidbError,
	expectToThrowDrizzlidbErrorAsync,
} from "@/error/test";
import type { AtLeastOne } from "@/shared/types/util";
import { getRandomUuid } from "@/shared/util";
import { createTable, type Table } from "@/table";
import { InsertQueryBuilder } from "./insert";
import "fake-indexeddb/auto";

const driver = new IdbStorageDriver();

const createUsersV1 = () =>
	createTable(
		"Users",
		{
			age: number(),
			createdOn: date().defaultNow(),
			editedOn: date().defaultNow().updateNow(),
			email: email(),
			id: serial(),
			name: string(),
		},
		({ email, id, createdOn, editedOn }, { uniq, pk, index }) => [
			pk().on(id),
			uniq().on(email),
			index().on(createdOn),
			index().on(editedOn),
		],
	);

const createPostsV1 = () =>
	createTable(
		"Posts",
		{
			content: string(),
			createdOn: date().defaultNow(),
			editedOn: date().defaultNow().updateNow(),
			postId: string(),
			userId: number(),
		},
		({ createdOn, editedOn, postId, userId }, { pk, index }) => [
			pk().on(userId, postId),
			index().on(createdOn),
			index().on(editedOn),
		],
	);

const createTestDatabase = <TTables extends AtLeastOne<Table>>(
	tables: TTables,
	name = `Test DB - ${getRandomUuid()}`,
) => createDatabase<TTables>({ driver, name, tables });

const destroyDbs = (...dbs: ReadonlyArray<DrizzlidbDatabase>) =>
	Promise.all(dbs.map((db) => db.destroy()));

/** Fresh Users database + table pair */
const createUsersV1TestContext = async () => {
	const UsersV1 = createUsersV1();
	const db = await createTestDatabase([UsersV1]);

	return { db, UsersV1 };
};

/** Seeds `id=1, email=seed@example.com, name=seed, age=30` into Users */
const seedUsersRow = async (db: DrizzlidbDatabase, UsersV1: Table) => {
	await db
		.from(UsersV1)
		.insert()
		.values({
			age: 30,
			email: "seed@example.com",
			id: 1,
			name: "seed",
		})
		.execute();
};

const { clone, execute, onConflict, prepare, returning, run, values } =
	InsertQueryBuilder.prototype;

describe.concurrent(InsertQueryBuilder, () => {
	describe("initialization", () => {
		it("should initialize the default state without throwing", async () => {
			const UsersV1 = createUsersV1();
			const PostsV1 = createPostsV1();

			const db = await createTestDatabase([UsersV1, PostsV1]);

			const _insertQuery = db.from(UsersV1).insert();
			const _insertQuery2 = db.from(PostsV1).insert();

			return destroyDbs(db);
		});
	});

	describe(clone, () => {
		it("should deep-copy the builder so mutations don't leak to the original", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const query = db.from(UsersV1).insert();

			const clonedQuery = query
				.clone()
				.values({ age: 2, email: "b@example.com", id: 2, name: "b" });

			// Ideal: the original is unaffected by the clone's values.
			const originalCount = await query.execute();
			expect(originalCount).toBe(0);

			const seeded = await clonedQuery.returning();

			expect(seeded).toHaveLength(1);
			expect(seeded[0]).toMatchObject({
				age: 2,
				email: "b@example.com",
				id: 2,
				name: "b",
			});
		});

		it("should not share configured state (onConflict) with the original", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const query = db.from(UsersV1).insert().values({
				age: 2,
				email: "seed@example.com",
				id: 2,
				name: "blocked",
			});

			// Clone gets onConflict; original must remain unaffected.
			const cloned = query.clone().onConflict({ do: "nothing" });

			const clonedCount = await cloned.execute();
			expect(clonedCount).toBe(0);

			// Original has no onConflict, so it throws on the conflict.
			await expectToThrowDrizzlidbErrorAsync(
				() => query.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);
		});
	});

	describe(execute, () => {
		it("should persist the inserted rows and return the number of rows added", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const count = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 30, email: "a@example.com", id: 1, name: "a" },
					{ age: 31, email: "b@example.com", id: 2, name: "b" },
					{ age: 32, email: "c@example.com", id: 3, name: "c" },
				)
				.execute();

			expect(count).toBe(3);

			// Check that rows are actually persisted.
			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(3);
			expect(all.map((r) => r.name)).toEqual(["a", "b", "c"]);
		});

		it("should have changes reverted on errors", async () => {
			// Same primary key twice in one batch -> transaction error -> whole batch fails.
			const { UsersV1, db } = await createUsersV1TestContext();

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values(
							{ age: 30, email: "a@example.com", id: 1, name: "a" },
							{ age: 30, email: "a2@example.com", id: 1, name: "a2" },
						)
						.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);

			// Transaction should have rolled back -> table empty.
			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(0);
		});
	});

	describe(onConflict, () => {
		it("should not be callable more than once with the same action", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const query = db.from(UsersV1).insert();

			query.onConflict({ do: "nothing" });

			expectToThrowDrizzlidbError(
				() => query.onConflict({ do: "nothing" }),
				DrizzlidbErrorCodeEnum.InvalidQuery,
			);

			// Same for the update action.
			const updateQuery = db
				.from(UsersV1)
				.insert()
				.onConflict({
					do: "update",
					set: { name: "x" },
					target: UsersV1.c.email,
				});

			expectToThrowDrizzlidbError(
				() =>
					updateQuery.onConflict({
						do: "update",
						set: { name: "y" },
						target: UsersV1.c.email,
					}),
				DrizzlidbErrorCodeEnum.InvalidQuery,
			);
		});

		it("should allow switching to a different action", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const query = db.from(UsersV1).insert();

			expect(() =>
				query
					.onConflict({ do: "nothing" })
					.onConflict({
						do: "update",
						set: { name: "x" },
						target: UsersV1.c.email,
					})
					.onConflict({ do: "nothing" }),
			).not.toThrow();
		});

		it("should reject composite targets containing foreign-table column-likes", async () => {
			const UsersV1 = createUsersV1();
			const PostsV1 = createPostsV1();
			const db = await createTestDatabase([UsersV1, PostsV1]);

			const query = db.from(UsersV1).insert();

			expectToThrowDrizzlidbError(
				() =>
					query.onConflict({
						do: "nothing",
						target: [UsersV1.c.email, PostsV1.c.postId],
					}),
				DrizzlidbErrorCodeEnum.InvalidQuery,
			);
		});

		it("should require a target and set for update conflicts at the type level", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const getQuery = () => db.from(UsersV1).insert();

			// @ts-expect-error An update conflict requires a target.
			getQuery().onConflict({ do: "update", set: { name: "updated" } });

			// @ts-expect-error An update conflict requires a set payload.
			getQuery().onConflict({ do: "update", target: UsersV1.c.email });
		});
	});

	describe(prepare, () => {});

	describe(returning, () => {
		it("should return the inserted rows in insertion order", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const result = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 30, email: "a@example.com", id: 1, name: "a" },
					{ age: 31, email: "b@example.com", id: 2, name: "b" },
				)
				.returning();

			expect(result).toHaveLength(2);
			expect(result[0]).toMatchObject({ age: 30, id: 1, name: "a" });
			expect(result[1]).toMatchObject({ age: 31, id: 2, name: "b" });

			// Defaulted columns are resolved in the returned rows.
			expect(result[0]?.createdOn).toBeInstanceOf(Date);
		});

		it("should return updated rows for conflicts resolved via update", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const result = await db
				.from(UsersV1)
				.insert()
				.values({ age: 31, email: "seed@example.com", name: "blocked" })
				.onConflict({
					do: "update",
					set: { name: "updated" },
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({ id: 1, name: "updated" });
		});

		it("should not return skipped rows (do nothing / setWhere-false)", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const nothing = await db
				.from(UsersV1)
				.insert()
				.values({ age: 31, email: "seed@example.com", name: "blocked" })
				.onConflict({ do: "nothing" })
				.returning();

			const setWhereFalse = await db
				.from(UsersV1)
				.insert()
				.values({ age: 31, email: "seed@example.com", name: "blocked" })
				.onConflict({
					do: "update",
					set: { name: "x" },
					setWhere: (preExistingRow) => preExistingRow.age === 99,
					target: UsersV1.c.email,
				})
				.returning();

			expect(nothing).toEqual([]);
			expect(setWhereFalse).toEqual([]);
		});

		it("should return data as specified by custom schema", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const result = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 30, email: "a@example.com", id: 1, name: "a" },
					{ age: 31, email: "b@example.com", id: 2, name: "b" },
				)
				.returning({
					age: UsersV1.c.age,
					storedName: UsersV1.c.name,
					userId: UsersV1.c.id,
				});

			expect(result).toHaveLength(2);
			expect(result[0]).toStrictEqual({ age: 30, storedName: "a", userId: 1 });
			expect(result[1]).toStrictEqual({ age: 31, storedName: "b", userId: 2 });
		});
	});

	describe(run, () => {
		it("should insert rows and resolve without a value", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const result = await db
				.from(UsersV1)
				.insert()
				.values({ age: 30, email: "a@example.com", id: 1, name: "a" })
				.run();

			expect(result).toBeUndefined();

			const adapter = db["~adapter"];
			const all = await adapter.trx(["Users"], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
		});
	});

	describe("transactions", () => {
		it("should resolve conflicts with the same semantics inside an explicit trx", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const trxResult = await db.trx([UsersV1], "readwrite", async (from) => {
				const count = await from(UsersV1)
					.insert()
					.values({
						age: 31,
						email: "seed@example.com",
						name: "blocked",
					})
					.onConflict({ do: "nothing" })
					.execute();

				const updated = await from(UsersV1)
					.insert()
					.values({
						age: 31,
						email: "seed@example.com",
						name: "updated-in-trx",
					})
					.onConflict({
						do: "update",
						set: { name: "updated-in-trx" },
						target: UsersV1.c.email,
					})
					.returning();

				return { count, updated };
			});

			expect(trxResult.count).toBe(0);
			expect(trxResult.updated).toHaveLength(1);
			expect(trxResult.updated[0]).toMatchObject({
				id: 1,
				name: "updated-in-trx",
			});

			// The update persists after the trx commits.
			const adapter = db["~adapter"];
			const persisted = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(persisted).toHaveLength(1);
			expect(persisted[0]).toMatchObject({ name: "updated-in-trx" });
		});

		it("should roll back conflict resolution when the trx throws", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db.trx([UsersV1], "readwrite", async (from) => {
						await from(UsersV1)
							.insert()
							.values({
								age: 31,
								email: "seed@example.com",
								name: "attempt",
							})
							.onConflict({
								do: "update",
								set: { name: "should-rollback" },
								target: UsersV1.c.email,
							})
							.execute();

						// Simulate a failure after the upsert; the trx must not commit.
						throw new Error("forced trx failure");
					}),
				DrizzlidbErrorCodeEnum.TransactionError,
			);

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ name: "seed" });
		});
	});

	describe("conflict behavior", () => {
		it("should throw on uniqueness conflicts when no onConflict is configured", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 31,
							email: "other@example.com",
							id: 1,
							name: "primary-key-conflict",
						})
						.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 31,
							email: "seed@example.com",
							name: "unique-index-conflict",
						})
						.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);
		});

		it("should skip rows conflicting on any unique constraint when targetless", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const primaryKeyConflict = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "pk-conflict@example.com",
					id: 1,
					name: "ignored",
				})
				.onConflict({ do: "nothing" })
				.returning();

			const uniqueIndexConflict = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 32,
					email: "seed@example.com",
					name: "also-ignored",
				})
				.onConflict({ do: "nothing" })
				.execute();

			const inserted = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 33,
					email: "fresh@example.com",
					name: "kept",
				})
				.onConflict({ do: "nothing" })
				.returning();

			expect(primaryKeyConflict).toEqual([]);
			expect(uniqueIndexConflict).toBe(0);
			expect(inserted).toHaveLength(1);
			expect(inserted[0]).toMatchObject({ name: "kept" });
		});

		it("should throw on a primary-key collision when an update moves onto another row's key", async () => {
			// The seed row is moved onto the key of a second existing row. The underlying add/put violates the primary-key constraint, which aborts the whole transaction — nothing may be persisted.
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);
			await db
				.from(UsersV1)
				.insert()
				.values({
					age: 40,
					email: "second@example.com",
					id: 2,
					name: "second",
				})
				.execute();

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 99,
							email: "seed@example.com",
							name: "attempt",
						})
						.onConflict({
							do: "update",
							set: { id: 2 },
							target: UsersV1.c.email,
						})
						.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(2);
			expect(all[0]).toMatchObject({ email: "seed@example.com", id: 1 });
			expect(all[1]).toMatchObject({ email: "second@example.com", id: 2 });
		});

		it("should skip rows conflicting on the targeted primary key", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const skipped = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "pk-conflict@example.com",
					id: 1,
					name: "ignored",
				})
				.onConflict({ do: "nothing", target: UsersV1.c.id })
				.execute();

			expect(skipped).toBe(0);
		});

		it("should skip rows conflicting on a targeted unique index", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const skipped = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "seed@example.com",
					name: "ignored",
				})
				.onConflict({ do: "nothing", target: UsersV1.c.email })
				.returning();

			expect(skipped).toEqual([]);
		});

		it("should accept a callback resolving to a single column-like target", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const skipped = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "seed@example.com",
					name: "ignored",
				})
				.onConflict({ do: "nothing", target: ({ email }) => email })
				.returning();

			expect(skipped).toEqual([]);
		});

		it("should accept a callback resolving to a composite target", async () => {
			const PostsV1 = createPostsV1();
			const db = await createTestDatabase([PostsV1]);

			await db
				.from(PostsV1)
				.insert()
				.values({ content: "seed", postId: "p1", userId: 1 })
				.execute();

			const skipped = await db
				.from(PostsV1)
				.insert()
				.values({ content: "same-key", postId: "p1", userId: 1 })
				.onConflict({
					do: "nothing",
					target: ({ userId, postId }) => [userId, postId],
				})
				.execute();

			expect(skipped).toBe(0);
		});

		it("should still throw when a non-targeted constraint conflicts", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 31,
							email: "fresh@example.com",
							id: 1,
							name: "primary-key-conflict",
						})
						.onConflict({ do: "nothing", target: UsersV1.c.email })
						.execute(),
				DrizzlidbErrorCodeEnum.AdapterError,
			);
		});

		it("should require every member of a composite target to conflict", async () => {
			const PostsV1 = createPostsV1();
			const db = await createTestDatabase([PostsV1]);

			await db
				.from(PostsV1)
				.insert()
				.values({ content: "seed", postId: "p1", userId: 1 })
				.execute();

			const skipped = await db
				.from(PostsV1)
				.insert()
				.values({ content: "same-key", postId: "p1", userId: 1 })
				.onConflict({
					do: "nothing",
					target: [PostsV1.c.userId, PostsV1.c.postId],
				})
				.execute();

			const inserted = await db
				.from(PostsV1)
				.insert()
				.values({ content: "new-key", postId: "p2", userId: 1 })
				.onConflict({
					do: "nothing",
					target: [PostsV1.c.postId, PostsV1.c.userId],
				})
				.returning();

			expect(skipped).toBe(0);
			expect(inserted).toHaveLength(1);
			expect(inserted[0]).toMatchObject({ content: "new-key" });
		});

		it("should resolve each row of a mixed batch independently", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const result = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 31, email: "a@example.com", name: "kept-a" },
					{ age: 32, email: "seed@example.com", name: "ignored" },
					{ age: 33, email: "b@example.com", name: "kept-b" },
				)
				.onConflict({ do: "nothing" })
				.returning();

			expect(result).toHaveLength(2);
			expect(result[0]).toMatchObject({ name: "kept-a" });
			expect(result[1]).toMatchObject({ name: "kept-b" });
		});

		it("should reject targets that resolve to no unique constraint", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 31,
							email: "x@example.com",
							name: "x",
						})
						.onConflict({ do: "nothing", target: UsersV1.c.age })
						.execute(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			await expectToThrowDrizzlidbErrorAsync(
				() =>
					db
						.from(UsersV1)
						.insert()
						.values({
							age: 31,
							email: "x@example.com",
							name: "x",
						})
						.onConflict({
							do: "nothing",
							target: [UsersV1.c.id, UsersV1.c.email],
						})
						.execute(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should update the conflicting row with a static set payload", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const result = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 99,
					email: "seed@example.com",
					name: "blocked",
				})
				.onConflict({
					do: "update",
					set: { name: "updated" },
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({
				age: 30,
				email: "seed@example.com",
				id: 1,
				name: "updated",
			});
		});

		it("should pass existing and blocked rows to a set callback", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();
			const observed: string[] = [];

			await seedUsersRow(db, UsersV1);

			const result = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 99,
					email: "seed@example.com",
					name: "blocked",
				})
				.onConflict({
					do: "update",
					set: (preExistingRow, blockedInsertRow) => {
						observed.push(preExistingRow.name, blockedInsertRow.name);

						return {
							age: preExistingRow.age + 1,
							name: blockedInsertRow.name,
						};
					},
					target: UsersV1.c.email,
				})
				.returning();

			expect(observed).toEqual(["seed", "blocked"]);
			expect(result[0]).toMatchObject({ age: 31, id: 1, name: "blocked" });
		});

		it("should insert as usual when no conflict exists for an update config", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const result = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "fresh@example.com",
					name: "fresh",
				})
				.onConflict({
					do: "update",
					set: { name: "should-not-apply" },
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({ name: "fresh" });
		});

		it("should update only when setWhere matches the existing row", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const updated = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 99,
					email: "seed@example.com",
					name: "attempt",
				})
				.onConflict({
					do: "update",
					set: { name: "updated" },
					setWhere: (preExistingRow) => preExistingRow.age === 30,
					target: UsersV1.c.email,
				})
				.returning();

			const skipped = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 99,
					email: "seed@example.com",
					name: "attempt",
				})
				.onConflict({
					do: "update",
					set: { name: "never" },
					setWhere: (preExistingRow) => preExistingRow.age === 99,
					target: UsersV1.c.email,
				})
				.returning();

			expect(updated).toHaveLength(1);
			expect(updated[0]).toMatchObject({ name: "updated" });
			expect(skipped).toEqual([]);
		});

		it("should leave the row untouched when setWhere blocks a key move", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const result = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 99,
					email: "seed@example.com",
					name: "attempt",
				})
				.onConflict({
					do: "update",
					set: { id: 99, name: "moved" },
					setWhere: () => false,
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toEqual([]);

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ id: 1, name: "seed" });
		});

		it("should pass both existing and blocked rows to a setWhere callback", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const updated = await db
				.from(UsersV1)
				.insert()
				.values({ age: 99, email: "seed@example.com", name: "attempt" })
				.onConflict({
					do: "update",
					set: { name: "updated" },
					setWhere: (preExistingRow, blockedInsertRow) =>
						blockedInsertRow.age > preExistingRow.age,
					target: UsersV1.c.email,
				})
				.returning();

			// 99 > 30 (the seeded row's age), so the update should apply.
			expect(updated).toHaveLength(1);
			expect(updated[0]).toMatchObject({ name: "updated" });
		});

		it("should preserve composite primary-key identity when updating", async () => {
			const PostsV1 = createPostsV1();
			const db = await createTestDatabase([PostsV1]);

			await db
				.from(PostsV1)
				.insert()
				.values({ content: "seed", postId: "p1", userId: 1 })
				.execute();

			const result = await db
				.from(PostsV1)
				.insert()
				.values({ content: "blocked", postId: "p1", userId: 1 })
				.onConflict({
					do: "update",
					set: { content: "updated" },
					target: [PostsV1.c.userId, PostsV1.c.postId],
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({
				content: "updated",
				postId: "p1",
				userId: 1,
			});
		});

		it("should delete the stale row when a composite primary key is moved", async () => {
			const PostsV1 = createPostsV1();
			const db = await createTestDatabase([PostsV1]);

			await db
				.from(PostsV1)
				.insert()
				.values({ content: "seed", postId: "p1", userId: 1 })
				.execute();

			const result = await db
				.from(PostsV1)
				.insert()
				.values({ content: "blocked", postId: "p1", userId: 1 })
				.onConflict({
					do: "update",
					set: { postId: "p2" },
					target: [PostsV1.c.userId, PostsV1.c.postId],
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({
				content: "seed",
				postId: "p2",
				userId: 1,
			});

			const adapter = db["~adapter"];
			const all = await adapter.trx([PostsV1.name], "readonly", (trx) =>
				trx.table("Posts").getAll(),
			);

			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ postId: "p2", userId: 1 });
		});

		it("should delete the stale row when an update changes the primary key", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const updated = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 30,
					email: "seed@example.com",
					id: 2,
					name: "blocked",
				})
				.onConflict({
					do: "update",
					set: { id: 2, name: "moved" },
					target: UsersV1.c.email,
				})
				.returning();

			const reusedKey = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "other@example.com",
					id: 1,
					name: "reused",
				})
				.returning();

			expect(updated[0]).toMatchObject({ id: 2, name: "moved" });
			expect(reusedKey).toHaveLength(1);
			expect(reusedKey[0]).toMatchObject({ id: 1, name: "reused" });
		});

		it("should resolve two conflicting pending row inserts that move the same key to different keys", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const results = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 31, email: "seed@example.com", name: "first" },
					{ age: 32, email: "seed@example.com", name: "second" },
				)
				.onConflict({
					do: "update",
					set: (preExistingRow, blockedInsertRow) => ({
						id: preExistingRow.id + 1,
						name: blockedInsertRow.name,
					}),
					target: UsersV1.c.email,
				})
				.returning();

			expect(results).toHaveLength(1);
			expect(results[0]).toMatchObject({ id: 3, name: "second" });

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ id: 3, name: "second" });
		});

		it("should count inserted and updated rows but not skipped ones", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);
			await db
				.from(UsersV1)
				.insert()
				.values({
					age: 40,
					email: "second@example.com",
					id: 2,
					name: "second",
				})
				.execute();

			const count = await db
				.from(UsersV1)
				.insert()
				.values(
					{
						// updates the seed row
						age: 99,
						email: "seed@example.com",
						name: "blocked-update",
					},
					{
						// skipped: setWhere fails against existing age 40
						age: 99,
						email: "second@example.com",
						name: "blocked-skip",
					},
					{
						// plain insert
						age: 33,
						email: "fresh@example.com",
						name: "fresh",
					},
				)
				.onConflict({
					do: "update",
					set: { name: "updated" },
					setWhere: (preExistingRow) => preExistingRow.age < 35,
					target: UsersV1.c.email,
				})
				.execute();

			expect(count).toBe(2);
		});

		it("should resolve repeated conflicts against the same row within a batch", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const results = await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 31, email: "seed@example.com", name: "first" },
					{ age: 32, email: "seed@example.com", name: "second" },
					{ age: 33, email: "seed@example.com", name: "third" },
				)
				.onConflict({
					do: "update",
					set: { name: "updated" },
					target: UsersV1.c.email,
				})
				.returning();

			expect(results).toHaveLength(1);

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ name: "updated" });
		});

		it("should detect duplicates that only exist within the batch itself", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await db
				.from(UsersV1)
				.insert()
				.values(
					{ age: 1, email: "dup@example.com", name: "a" },
					{ age: 2, email: "dup@example.com", name: "b" },
				)
				.onConflict({ do: "nothing" })
				.execute();

			const adapter = db["~adapter"];
			const all = await adapter.trx([UsersV1.name], "readonly", (trx) =>
				trx.table("Users").getAll(),
			);

			expect(all).toHaveLength(1);
		});

		it("should update the editedOn (updateNow) column on a conflict update", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			// Seed with editedOn at epoch 0. A conflict update must bump it
			await db
				.from(UsersV1)
				.insert()
				.values({
					age: 30,
					editedOn: new Date(0),
					email: "seed@example.com",
					id: 1,
					name: "seed",
				})
				.execute();

			const result = await db
				.from(UsersV1)
				.insert()
				.values({ age: 31, email: "seed@example.com", name: "blocked" })
				.onConflict({
					do: "update",
					set: { name: "updated" },
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toHaveLength(1);
			// ~onUpdate runs for every column, so editedOn moves past epoch 0.
			const editedOn = result[0]?.editedOn;
			expect(editedOn).toBeInstanceOf(Date);
			expect(editedOn?.getTime() ?? -1).toBeGreaterThan(0);
		});

		it("should resolve DO NOTHING for rows relying on an auto-generated serial primary key", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			// A row without an explicit serial id can't conflict on the PK (the generator always hands out a fresh key), so that check is skipped. A conflict on the unique email is still caught however.
			const skipped = await db
				.from(UsersV1)
				.insert()
				.values({
					age: 31,
					email: "seed@example.com",
					name: "blocked",
				})
				.onConflict({ do: "nothing" })
				.returning();

			expect(skipped).toEqual([]);

			// No conflict at all: the row still inserts with an auto-generated id.
			const inserted = await db
				.from(UsersV1)
				.insert()
				.values({ age: 32, email: "fresh@example.com", name: "kept" })
				.onConflict({ do: "nothing" })
				.returning();

			expect(inserted).toHaveLength(1);
			expect(inserted[0]).toMatchObject({ name: "kept" });
			expect(inserted[0]?.id).toBeTypeOf("number");
		});

		it("should use a composite unique secondary index as a conflict target", async () => {
			// A composite unique index is a valid conflict target: its key is the full (teamId, memberName) tuple.
			const TeamsV1 = createTable(
				"TeamsMembers",
				{
					addedOn: date().defaultNow(),
					id: serial(),
					memberName: string(),
					teamId: number(),
				},
				({ id, teamId, memberName, addedOn }, { pk, uniq, index }) => [
					pk().on(id),
					uniq().on(teamId, memberName),
					index().on(addedOn),
				],
			);

			const db = await createTestDatabase([TeamsV1]);

			await db
				.from(TeamsV1)
				.insert()
				.values({ id: 1, memberName: "Conrad", teamId: 1 })
				.execute();

			// Same (teamId, memberName) pair -> skipped.
			const skipped = await db
				.from(TeamsV1)
				.insert()
				.values({ id: 2, memberName: "Conrad", teamId: 1 })
				.onConflict({
					do: "nothing",
					target: [TeamsV1.c.teamId, TeamsV1.c.memberName],
				})
				.returning();

			// Different teamId -> no conflict, inserts.
			const inserted = await db
				.from(TeamsV1)
				.insert()
				.values({ id: 3, memberName: "Conrad", teamId: 2 })
				.onConflict({
					do: "nothing",
					target: [TeamsV1.c.teamId, TeamsV1.c.memberName],
				})
				.returning();

			expect(skipped).toEqual([]);
			expect(inserted).toHaveLength(1);
			expect(inserted[0]).toMatchObject({ memberName: "Conrad", teamId: 2 });
		});

		it("should give setWhere access to the exact blocked insert row (before defaults/updates)", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			await seedUsersRow(db, UsersV1);

			const rawInsert = {
				age: 55,
				createdOn: new Date("2020-01-01"),
				email: "seed@example.com",
				name: "raw",
			};

			const result = await db
				.from(UsersV1)
				.insert()
				.values(rawInsert)
				.onConflict({
					do: "update",
					set: { name: "updated" },
					setWhere: (_preExistingRow, blockedInsertRow) => {
						expect(blockedInsertRow).toStrictEqual(rawInsert);
						return true;
					},
					target: UsersV1.c.email,
				})
				.returning();

			expect(result).toHaveLength(1);
			expect(result[0]).toMatchObject({ name: "updated" });
		});
	});

	describe(values, () => {
		it("should accept one or more values matching the table's insert type", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();
			const PostsV1 = createPostsV1();
			const db2 = await createTestDatabase([PostsV1]);

			db.from(UsersV1)
				.insert()
				.values({ age: 31, email: "foo@example.com", name: "foo" });

			db.from(UsersV1).insert().values(
				{ age: 13, email: "bar@example.com", name: "bar" },
				{ age: 12, email: "baz@example.com", id: 45, name: "baz" },
				{
					age: 69,
					createdOn: new Date(),
					email: "uwaaa@kek.com",
					name: "uwaaa",
				},
			);

			db2.from(PostsV1).insert().values({
				content: "Foo bar Baz",
				postId: "foo",
				userId: 45,
			});

			db2.from(PostsV1).insert().values(
				{
					content: "Foo bar Baz",
					postId: "foo",
					userId: 45,
				},
				{
					content: "sasksklskasaska",
					createdOn: new Date(),
					postId: "eeew",
					userId: 32,
				},
			);
		});

		it("should error on the type-level when a given value doesn't match the table's insert type", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();
			const PostsV1 = createPostsV1();
			const db2 = await createTestDatabase([PostsV1]);

			db.from(UsersV1).insert().values({
				//@ts-expect-error Testing errors
				age: "31",
				email: "foo@example.com",
				name: "foo",
			});

			db.from(UsersV1).insert().values(
				{
					//@ts-expect-error Testing errors
					age: 13n,
					email: "bar@example.com",
					name: "bar",
				},
				{
					age: 12,
					email: "baz@example.com",
					id: 45,
					name: "baz",
				},
			);

			db2
				.from(PostsV1)
				.insert()
				.values({
					//@ts-expect-error Testing errors
					content: new Blob(["Foo bar Baz"]),
					postId: "foo",
					userId: 45,
				});

			db2.from(PostsV1).insert().values(
				{
					content: "Foo bar Baz",
					postId: "foo",
					userId: 45,
				},
				{
					content: "sasksklskasaska",
					//@ts-expect-error Testing errors
					createdOn: 3223111212,
					postId: "eeew",
					userId: 32,
				},
			);
		});

		it("should not be callable more than once", async () => {
			const { UsersV1, db } = await createUsersV1TestContext();

			const query = db.from(UsersV1).insert();

			expectToThrowDrizzlidbError(
				() =>
					query
						.values({ age: 21, email: "dad@gmail.com", name: "dad" })
						.values({ age: 22, email: "dada@gmail.com", name: "dada" }),
				DrizzlidbErrorCodeEnum.InvalidQuery,
			);
		});
	});
});
