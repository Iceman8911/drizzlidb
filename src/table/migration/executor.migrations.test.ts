import { describe, expect, it } from "bun:test";
import type { StorageTableRow } from "@/adapter/base";
import { boolean, number, string } from "@/column";
import { getFullKeyPathFromColumnLike } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { IdxBuilderTypeEnum, type IdxName } from "@/table/index-builder";
import { MIN_TABLE_VERSION } from "@/table/table";
import { executeMigrations, rehashMigrationsFromScratch } from "./executor";
import type { MigrationHash } from "./hash";
import testUtils, { type SeedMeta } from "./test-utils";

describe(executeMigrations, () => {
	describe("version & lifecycle", () => {
		it("is a no-op when migrations.length brings version to currentVersion", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: ({ result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION); // 1 + 0 = 1
				},
				migrations: [],
				table: testUtils.freshUsers(),
			});
		});

		it("throws when currentVersion exceeds migration target", async () => {
			await expectToThrowDrizzlidbErrorAsync(
				() =>
					testUtils.runMigrationInUpgrade({
						// No migrations defined: target version is MIN_TABLE_VERSION.
						// Persisted meta says v5, so currentVersion (5) > target (1).
						migrations: [],
						seedMeta: { version: 5 },
						seedRows: testUtils.seedAlice(),
						table: testUtils.freshUsers(),
					}),
				// The executor throws a migration error which the driver wraps as
				// AdapterError at the onUpgrade boundary.
				DrizzlidbErrorCodeEnum.AdapterError,
			);
		});

		it("slices pending migrations from currentVersion (skips already-run ones)", async () => {
			// m1 and m2 touch independent columns so slicing is verifiable.
			// Seeding meta version 2 means m1 already ran, so only m2 executes.
			const m1 = testUtils.buildMigrations((m) =>
				m.addColumn("score", number(), 0),
			);
			const m2 = testUtils.buildMigrations((m) =>
				m.addColumn("level", number(), 100),
			);

			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					// m2 ran: every row gained "level".
					expect(rows.every((r: StorageTableRow) => r.level === 100)).toBe(
						true,
					);
					// m1 was skipped: "score" was never added by this run.
					expect(rows.some((r: StorageTableRow) => "score" in r)).toBe(false);
				},
				migrations: [m1, m2],
				seedMeta: { version: 2 },
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
				// Hash verification is off: this test only checks version-slicing
				verifyHash: false,
			});
		});

		it("persists the version even when the table has zero rows", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows).toHaveLength(0);

					const metaRecord = await testUtils.readTableMeta(adapter);
					expect(metaRecord?.version).toBe(MIN_TABLE_VERSION + 1);
				},
				// no seedRows
				migrations: [
					testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
				],
				table: testUtils.freshUsers(),
			});
		});

		it("falls back to MIN_TABLE_VERSION when no persisted meta exists (brand-new database)", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 2);
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(
						rows.every((r: StorageTableRow) => "score" in r && "level" in r),
					).toBe(true);
				},
				migrations: [
					testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
					testUtils.buildMigrations((m) => m.addColumn("level", number(), 100)),
				],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});
	});

	describe("column operations", () => {
		describe("addColumn", () => {
			it("backfills every existing row with a static value", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.secondaryKeyMap.size).toBe(1);
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.every((r: StorageTableRow) => r.role === "user")).toBe(
							true,
						);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.addColumn("role", string(), "user"),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("backfills via a callback that sees the source row", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows).toEqual(
							expect.arrayContaining([
								expect.objectContaining({ name: "alice", upper: "ALICE" }),
								expect.objectContaining({ name: "bob", upper: "BOB" }),
							]),
						);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.addColumn("upper", string(), (sourceRow) =>
								(sourceRow as { name: string }).name.toUpperCase(),
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("decodes encoded source values before handing them to the backfill callback", async () => {
				let captured: unknown;
				await testUtils.runMigrationInUpgrade({
					assert: async () => {
						expect(captured).toBe(true); // not 1
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.addColumn("flag", boolean(), (sourceRow) => {
								captured = (sourceRow as { active: unknown }).active;
								return true;
							}),
						),
					],
					seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
					table: testUtils.freshUsersWithIndexedBoolean(),
				});
			});

			it("throws when the column already exists in a row", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.addColumn("name", string(), "x"),
								),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("dropColumn", () => {
			it("strips the column from every row", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
						expect(rows.every((r: StorageTableRow) => "id" in r)).toBe(true);
					},
					migrations: [testUtils.buildMigrations((m) => m.dropColumn("name"))],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("drops multiple columns in a single op", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(
							rows.every(
								(r: StorageTableRow) => !("name" in r) && !("age" in r),
							),
						).toBe(true);
						expect(rows.every((r: StorageTableRow) => "id" in r)).toBe(true);
					},
					migrations: [
						testUtils.buildMigrations((m) => m.dropColumn("name", "age")),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("throws when dropping a primary-key column (build-time invariant)", async () => {
				// NOTE: MigrationBuilder validates PK drop at build time, throwing InvalidSchema.
				// This happens before onUpgrade, so the error is NOT wrapped as AdapterError.
				await expectToThrowDrizzlidbErrorAsync(() => {
					testUtils.buildMigrations((m) => m.dropColumn("id"));
					return Promise.resolve();
				}, DrizzlidbErrorCodeEnum.InvalidSchema);
			});
		});

		describe("renameColumn", () => {
			it("moves the stored value to the new key on every row", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
						expect(rows.map((r: StorageTableRow) => r.fullName).sort()).toEqual(
							["alice", "bob"],
						);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameColumn("name", "fullName"),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("throws when the source column is missing from the evolving schema", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.renameColumn("missing", "x"),
								),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("no-ops on a self-rename (old name === new name)", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.map((r) => r.name).sort()).toEqual(["alice", "bob"]);

						expect(result.columns.name).toBeDefined();
						const remaining = [...result.secondaryKeyMap.values()];
						expect(remaining).toHaveLength(1);
						expect(
							getFullKeyPathFromColumnLike(remaining[0]!.columnLikes[0]),
						).toBe("name");
					},
					migrations: [
						testUtils.buildMigrations((m) => m.renameColumn("name", "name")),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("throws when renaming onto an existing column name (runtime guard)", async () => {
				// The typed builder rejects this at compile time; this guards
				// migrations built without type-checking (e.g. raw Migration arrays).
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) => m.renameColumn("name", "age")),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("alterColumn", () => {
			it("maps old values through the user transform", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.map((r: StorageTableRow) => r.name).sort()).toEqual([
							"ALICE",
							"BOB",
						]);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn("name", string(), (oldColumnData: unknown) =>
								String(oldColumnData).toUpperCase(),
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("preserves values as-is when no transform is supplied", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.map((r: StorageTableRow) => r.name).sort()).toEqual([
							"alice",
							"bob",
						]);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().nullable(),
								(old) => old as string | null,
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("decodes encoded values before handing them to the transform", async () => {
				let captured: unknown;
				await testUtils.runMigrationInUpgrade({
					assert: async () => {
						expect(captured).toBe(true); // not 1
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn(
								"active",
								boolean({ indexable: true }),
								(oldColumnData) => {
									captured = oldColumnData;
									return Boolean(oldColumnData);
								},
							),
						),
					],
					seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
					table: testUtils.freshUsersWithIndexedBoolean(),
				});
			});

			it("throws when the column doesn't exist in the evolving schema", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.alterColumn("missing", string(), String),
								),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("discards the old stored value when altering to a computed column (row loses the key)", async () => {
				// Computed columns derive at read time; the executor early-returns `rest`
				// and skips the transform.
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().computed((b) => b.from().map(() => "derived")),
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("surfaces ~onInsert validation failure as an adapter error", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.alterColumn(
										"name",
										string(),
										() => 123 as unknown as string,
									),
								),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});
	});

	describe("index side-effects", () => {
		describe("addIndex", () => {
			it("creates the index against existing rows (IDB auto-backfills)", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						// pre-existing name idx + new age idx = 2
						expect([...result.secondaryKeyMap.values()]).toHaveLength(2);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.addIndex((cols, { index }) => [
								index().on(cols.age as ColumnLike),
							]),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("refuses to add a primary-key index", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.addIndex((_cols, { pk }) => [
										pk().on(testUtils.freshUsers().c.id),
									]),
								),
							],
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("creates multiple indexes declared in a single op", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						// pre-existing name idx + two new = 3
						expect([...result.secondaryKeyMap.values()]).toHaveLength(3);
						expect(
							await adapter.schema.hasIndex({
								name: "users_age_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.addIndex((cols, { index }) => [
								index().on(cols.age as ColumnLike),
								index().on(cols.name as ColumnLike, cols.age as ColumnLike),
							]),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});
		});

		describe("dropIndex", () => {
			it("removes the named index from the adapter and the in-memory map", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.dropIndex("users_name_idx" as IdxName),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});
		});

		describe("renameIndex", () => {
			it("no-ops on a self-rename (old name === new name)", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const remaining = [...result.secondaryKeyMap.values()];
						expect(remaining).toHaveLength(1);
						expect(remaining[0]?.name).toBe("users_name_idx");
						expect(
							getFullKeyPathFromColumnLike(remaining[0]!.columnLikes[0]),
						).toBe("name");
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameIndex(
								"users_name_idx" as IdxName,
								"users_name_idx" as IdxName,
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("renames the index and replaces the old one", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const remaining = [...result.secondaryKeyMap.values()];
						expect(remaining).toHaveLength(1);
						expect(remaining[0]?.name).toBe("users_fullname_idx" as IdxName);
						expect(
							getFullKeyPathFromColumnLike(remaining[0]!.columnLikes[0]),
						).toBe("name");
						expect(
							await adapter.schema.hasIndex({
								name: "users_fullname_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameIndex(
								"users_name_idx" as IdxName,
								"users_fullname_idx" as IdxName,
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});
		});

		describe("dropColumn index cleanup", () => {
			it("drops related secondary indexes from adapter AND in-memory map", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [testUtils.buildMigrations((m) => m.dropColumn("name"))],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("drops the touched composite, preserves the unrelated single", async () => {
				// `age` backs the composite `users_name_age_idx` but not `users_name_idx`.
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const remaining = [...result.secondaryKeyMap.values()].map(
							(sk) => sk.name,
						);
						expect(remaining).toEqual(["users_name_idx" as IdxName]);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [testUtils.buildMigrations((m) => m.dropColumn("age"))],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsersWithCompositeIndex(),
				});
			});

			it("drops both single and composite indexes when a shared column is dropped", async () => {
				// `name` backs `users_name_idx` and the composite `users_name_age_idx`.
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [testUtils.buildMigrations((m) => m.dropColumn("name"))],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsersWithCompositeIndex(),
				});
			});
		});

		describe("renameColumn index rebuild", () => {
			it("rebuilds related indexes to reference the new name", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
						// biome-ignore lint/style/noNonNullAssertion: asserted toHaveLength(1) above
						const rebuilt = [...result.secondaryKeyMap.values()][0]!;
						expect(rebuilt.columnLikes[0]).toMatchObject({ name: "fullName" });
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameColumn("name", "fullName"),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("rebuilds a composite index, swapping the renamed leg in place", async () => {
				// `name` backs both `users_name_idx` and the composite `users_name_age_idx`.
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const rebuilt = [...result.secondaryKeyMap.values()];
						expect(rebuilt).toHaveLength(2);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: testUtils.TABLE_NAME,
							}),
						).toBe(true);

						const composite = rebuilt.find((sk) => sk.columnLikes.length === 2);
						expect(composite).toBeDefined();
						const [firstColumnLike, secondColumnLike] = (
							composite ?? { columnLikes: [] }
						).columnLikes;
						// biome-ignore lint/style/noNonNullAssertion: asserted composite toBeDefined above
						expect(getFullKeyPathFromColumnLike(firstColumnLike!)).toBe(
							"fullName",
						);
						// biome-ignore lint/style/noNonNullAssertion: asserted composite toBeDefined above
						expect(getFullKeyPathFromColumnLike(secondColumnLike!)).toBe("age");
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameColumn("name", "fullName"),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsersWithCompositeIndex(),
				});
			});

			it("updates the rebuilt index path to reference the renamed column", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
						// biome-ignore lint/style/noNonNullAssertion: asserted toHaveLength(1) above
						const rebuilt = [...result.secondaryKeyMap.values()][0]!;
						expect(getFullKeyPathFromColumnLike(rebuilt.columnLikes[0])).toBe(
							"fullName",
						);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameColumn("name", "fullName"),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("renames the column in pre-existing rows while leaving absent (sparse) keys untouched", async () => {
				const sparseSeed: StorageTableRow[] = [
					{ age: 30, id: 1, name: "alice" },
					{ age: 25, id: 2 }, // never had `name` (written under an older schema)
				];

				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						const byId = new Map(rows.map((r) => [r.id, r]));
						expect(byId.get(1)?.fullName).toBe("alice");
						expect("name" in (byId.get(1) as StorageTableRow)).toBe(false);
						expect("fullName" in (byId.get(2) as StorageTableRow)).toBe(false);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.renameColumn("name", "fullName"),
						),
					],
					seedRows: sparseSeed,
					table: testUtils.freshUsers(),
				});
			});
		});

		describe("shouldPreserveIndex integration", () => {
			it("keeps the index on same-type cfg-only alter (string → string with .nullable())", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().nullable(),
								(old) => old as string | null,
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("drops the index on type change (string → number)", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn("name", number(), () => 0),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});

			it("drops the index when the new column becomes computed", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
					},
					migrations: [
						testUtils.buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().computed((b) => b.from().map(() => "x")),
							),
						),
					],
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});
		});
	});

	describe("decode & codec contracts", () => {
		it("always encodes an indexable column even when the index is added in the same migration as addColumn", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows).toHaveLength(1);
					expect(rows[0]?.flagRaw).toBe(1);
					expect(rows[0]?.flagRaw).not.toBe(true);
				},
				migrations: [
					testUtils.buildMigrations((m) => {
						m.dropColumn("name");
						m.addColumn("flagRaw", boolean({ indexable: true }), true);
						m.addIndex((cols, { index }) => [
							index().on(cols.flagRaw as ColumnLike),
						]);
					}),
				],
				seedRows: [testUtils.seedAlice()[0] as StorageTableRow],
				table: testUtils.freshUsers(),
			});
		});

		it("stores the raw userland value when addColumn targets a non-indexable column", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows[0]?.flag).toBe(true);
					expect(rows[0]?.flag).not.toBe(1);
				},
				migrations: [
					testUtils.buildMigrations((m) =>
						m.addColumn("flag", boolean(), true),
					),
				],
				seedRows: testUtils.seedAlice(),
				table: testUtils.freshUsers(),
			});
		});

		it("re-encodes the stored value when alterColumn rewrites an indexed indexable column", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows[0]?.active).toBe(1);
					expect(rows[0]?.active).not.toBe(true);
				},
				migrations: [
					testUtils.buildMigrations((m) =>
						m.alterColumn(
							"active",
							boolean({ indexable: true }),
							(oldColumnData) => Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: testUtils.freshUsersWithIndexedBoolean(),
			});
		});

		it("drops the index and secondary-key entry when alterColumn removes the codec", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(
						await adapter.schema.hasIndex({
							name: "users_active_idx",
							table: testUtils.TABLE_NAME,
						}),
					).toBe(false);
					expect(
						[...result.secondaryKeyMap.values()].some((idx) =>
							getFullKeyPathFromColumnLike(idx.columnLikes[0]).includes(
								"active",
							),
						),
					).toBe(false);
				},
				migrations: [
					testUtils.buildMigrations((m) =>
						m.alterColumn("active", boolean(), (oldColumnData) =>
							Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: testUtils.freshUsersWithIndexedBoolean(),
			});
		});

		it("keeps the index and secondary-key entry when alterColumn retains the codec", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(
						await adapter.schema.hasIndex({
							name: "users_active_idx",
							table: testUtils.TABLE_NAME,
						}),
					).toBe(true);
					expect(
						[...result.secondaryKeyMap.values()].some((idx) =>
							getFullKeyPathFromColumnLike(idx.columnLikes[0]).includes(
								"active",
							),
						),
					).toBe(true);
				},
				migrations: [
					testUtils.buildMigrations((m) =>
						m.alterColumn(
							"active",
							boolean({ indexable: true }),
							(oldColumnData) => Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: testUtils.freshUsersWithIndexedBoolean(),
			});
		});
	});

	describe("multi-migration composition", () => {
		it("threads schema forward across migrations in declared order", async () => {
			const m1 = testUtils.buildMigrations((m) =>
				m.addColumn("count", number(), 1),
			);
			const m2 = testUtils.buildMigrations((m) =>
				m.renameColumn("count", "hits"),
			);
			const m3 = testUtils.buildMigrations((m) =>
				m.alterColumn(
					"hits",
					number(),
					(oldColumnData) => Number(oldColumnData) + 10,
				),
			);

			await testUtils.runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 3); // 4
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows.every((r: StorageTableRow) => r.hits === 11)).toBe(true);
				},
				migrations: [m1, m2, m3],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});

		it("runs multiple ops in a single migration sequentially against the evolving schema", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows.every((r: StorageTableRow) => !("a" in r))).toBe(true);
					expect(rows.every((r: StorageTableRow) => r.b === 2)).toBe(true);
				},
				migrations: [
					testUtils.buildMigrations((m) => {
						m.addColumn("a", number(), 1);
						m.addColumn("b", number(), 2);
						m.dropColumn("a");
					}),
				],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});

		it("chains add → alter → drop across multiple migrations, threading data forward", async () => {
			const m1 = testUtils.buildMigrations((m) =>
				m.addColumn("score", number(), 0),
			);
			const m2 = testUtils.buildMigrations((m) =>
				m.alterColumn(
					"score",
					number(),
					(oldColumnData) => Number(oldColumnData) + 5,
				),
			);
			const m3 = testUtils.buildMigrations((m) => m.dropColumn("score"));

			await testUtils.runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 3);
					const rows = await testUtils.readAllRows(
						adapter,
						testUtils.TABLE_NAME,
					);
					expect(rows.every((r: StorageTableRow) => !("score" in r))).toBe(
						true,
					);
					expect(rows).toHaveLength(2);
				},
				migrations: [m1, m2, m3],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});

		it("threads the evolving index map across migrations (m1 adds an index, m2 drops the column it touched)", async () => {
			const m1 = testUtils.buildMigrations((m) => {
				m.addColumn("score", number(), 0);
				m.addIndex((cols, { index }) => [index().on(cols.score as ColumnLike)]);
			});
			const m2 = testUtils.buildMigrations((m) => m.dropColumn("score"));

			await testUtils.runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					// Only `users_name_idx` should remain.
					expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
					expect(
						await adapter.schema.hasIndex({
							name: "users_score_idx",
							table: testUtils.TABLE_NAME,
						}),
					).toBe(false);
					expect(
						await adapter.schema.hasIndex({
							name: "users_name_idx",
							table: testUtils.TABLE_NAME,
						}),
					).toBe(true);
				},
				migrations: [m1, m2],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});
	});

	describe("persistence & metadata", () => {
		it("persists the resulting version into the TableMeta store for the next reopen", async () => {
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 2);

					const metaRecord = await testUtils.readTableMeta(adapter);
					expect(metaRecord?.version).toBe(MIN_TABLE_VERSION + 2);
					expect(metaRecord?.name).toBe(testUtils.TABLE_NAME);
					expect(typeof metaRecord?.appliedAtMs).toBe("number");
				},
				migrations: [
					testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
					testUtils.buildMigrations((m) => m.addColumn("level", number(), 100)),
				],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		});

		it("writes a current appliedAtMs (not a stale zero) on migration", async () => {
			const before = Date.now();
			await testUtils.runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const metaRecord = await testUtils.readTableMeta(adapter);
					expect(metaRecord?.appliedAtMs).toBeGreaterThanOrEqual(before);
					expect(metaRecord?.appliedAtMs).toBeLessThanOrEqual(Date.now());
				},
				migrations: [
					testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
				],
				seedRows: testUtils.seedAlice(),
				table: testUtils.freshUsers(),
			});
		});
	});

	describe("hash verification & toggle", () => {
		describe("true → true (verification on throughout)", () => {
			it("computes and persists hashes for a new migration", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.verifyMigration).toBe(true);
						expect(meta?.migrationHashes).toHaveLength(1);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)[0],
						).toHaveLength(1);
					},
					migrations: [
						testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
					],
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});
			});

			it("detects a tampered already-applied migration and throws", async () => {
				const m1Valid = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1Valid],
				});

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						testUtils.runMigrationInUpgrade({
							migrations: [
								testUtils.buildMigrations((m) =>
									m.addColumn("level", number(), 100),
								),
							],
							seedMeta: {
								hashes: expectedHashes,
								verify: true,
								version: MIN_TABLE_VERSION + 1,
							},
							seedRows: testUtils.seedAlice(),
							table: testUtils.freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("does not throw when previous migrations match their persisted hashes", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});
			});

			it("accumulates hashes across a reopen-with-new-migration cycle", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const m2 = testUtils.buildMigrations((m) =>
					m.addColumn("level", number(), 100),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toHaveLength(2);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)[1],
						).toHaveLength(1);
					},
					migrations: [m1, m2],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
				});
			});
		});

		describe("false → true (enable, triggers rehashMigrationsFromScratch)", () => {
			it("rehashes all migrations as a new baseline when transitioning false → true", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const m2 = testUtils.buildMigrations((m) =>
					m.addColumn("level", number(), 100),
				);

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await testUtils.readTableMeta(adapter);
						// Rehash populated hashes for ALL migrations, not just pending
						expect(meta?.migrationHashes).toHaveLength(2);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1, m2],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 2,
					},
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
					// Current code says true; persisted says false → triggers rehash
					verifyHash: true,
				});
			});

			it("false → true with no new migrations (the previously-stuck P0 case)", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await testUtils.readTableMeta(adapter);
						// This would have returned [] before the P0 fix
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)?.length,
						).toBeGreaterThan(0);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: true,
				});
			});

			it("false → true with a new migration appended", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const m2 = testUtils.buildMigrations((m) =>
					m.addColumn("level", number(), 100),
				);
				const m3 = testUtils.buildMigrations((m) =>
					m.addColumn("email", string(), "default@x.com"),
				);

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 3);
						const rows = await testUtils.readAllRows(
							adapter,
							testUtils.TABLE_NAME,
						);
						expect(
							rows.every((r: StorageTableRow) => r.email === "default@x.com"),
						).toBe(true);
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toHaveLength(3);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1, m2, m3],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 2,
					},
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
					verifyHash: true,
				});
			});
		});

		describe("true → false (disable, clobbers hashes)", () => {
			it("clobbers hashes when transitioning true → false", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: false,
				});
			});

			it("true → false with a new migration appended", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const m2 = testUtils.buildMigrations((m) =>
					m.addColumn("level", number(), 100),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1, m2],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAliceBob(),
					table: testUtils.freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("false → false (never enabled)", () => {
			it("keeps hashes empty when verification was never enabled", async () => {
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [
						testUtils.buildMigrations((m) => m.addColumn("score", number(), 0)),
					],
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("no-op guard", () => {
			it("returns early when version matches AND setting hasn't changed (true → true)", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const initialColumns = testUtils.freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await testUtils.readTableMeta(adapter);
						// The early return skipped the put, so hashes are unchanged from seed
						expect(meta?.migrationHashes).toEqual(expectedHashes);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});
			});

			it("returns early when version matches AND setting hasn't changed (false → false)", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);

				await testUtils.runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					},
					migrations: [m1],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("multi-reopen cycles", () => {
			it("survives true → false → true across reopen cycle", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				let capturedMeta: SeedMeta | undefined;

				// Open 1: verifyHash: true → hashes populated
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)?.length,
						).toBeGreaterThan(0);
						capturedMeta = {
							hashes: meta?.migrationHashes as ReadonlyArray<MigrationHash>,
							verify: true,
							version: MIN_TABLE_VERSION + 1,
						};
					},
					migrations: [m1],
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});

				// Open 2: verifyHash: false → hashes clobbered
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1],
					seedMeta: capturedMeta,
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: false,
				});

				// Open 3: verifyHash: true → rehash populated (new seed meta from open 2)
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)?.length,
						).toBeGreaterThan(0);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1],
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
					verifyHash: true,
				});
			});

			it("survives migrate → reopen with appended migration", async () => {
				const m1 = testUtils.buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const m2 = testUtils.buildMigrations((m) =>
					m.addColumn("level", number(), 100),
				);
				let capturedMeta: SeedMeta | undefined;

				// Open 1: 1 migration runs, capture meta
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						capturedMeta = {
							hashes: meta?.migrationHashes as ReadonlyArray<MigrationHash>,
							verify: true,
							version: MIN_TABLE_VERSION + 1,
						};
					},
					migrations: [m1],
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});

				// Open 2: seed with captured meta, 2 migrations (m1 + m2)
				// m1 already applied → only m2 runs, hashes accumulate to 2
				await testUtils.runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await testUtils.readTableMeta(adapter);
						expect(meta?.migrationHashes).toHaveLength(2);
						expect(meta?.version).toBe(MIN_TABLE_VERSION + 2);
					},
					migrations: [m1, m2],
					seedMeta: capturedMeta,
					seedRows: testUtils.seedAlice(),
					table: testUtils.freshUsers(),
				});
			});
		});
	});
});

describe("regression tests (index-executor refactor)", () => {
	it("addColumn → addIndex(unique) does not throw on duplicate backfill values", async () => {
		// Unique index is created after the row pass, so transient duplicate
		// backfill values don't trip it.
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rows = await testUtils.readAllRows(adapter, testUtils.TABLE_NAME);
				expect(rows).toHaveLength(1);
				expect(rows[0]?.email).toBeNull();
				expect([...result.secondaryKeyMap.values()]).toHaveLength(2);
			},
			migrations: [
				testUtils.buildMigrations((m) => {
					m.addColumn("email", string().nullable(), null);
					m.addIndex((cols, { unique }) => [
						unique().on(cols.email as ColumnLike),
					]);
				}),
			],
			seedRows: testUtils.seedAlice(),
			table: testUtils.freshUsers(),
		});
	});

	it("preserve-eligible alterColumn with transform drops and recreates the index", async () => {
		// A transform can produce transient duplicates on a unique index, so
		// even preserve-eligible indexes are dropped before and recreated after.
		const rows = testUtils.seedAliceBob();
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result }) => {
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.alterColumn("name", string(), (old) => String(old).toUpperCase()),
				),
			],
			seedRows: rows,
			table: testUtils.freshUsers(),
		});
	});

	it("renameColumn rebuilds index that is populated post-migration", async () => {
		// The rebuilt index is created after rows are renamed, so its entries
		// must reference the new name.
		await testUtils.runMigrationInUpgrade({
			assert: async ({ adapter }) => {
				const hasIndex = await adapter.schema.hasIndex({
					name: "users_name_idx",
					table: testUtils.TABLE_NAME,
				});
				expect(hasIndex).toBe(true);

				const idx = adapter.trx(
					[testUtils.TABLE_NAME],
					"readonly",
					async (trx) => {
						const t = trx.table(testUtils.TABLE_NAME);
						const index = t.index("users_name_idx");
						const entries: StorageTableRow[] = [];
						for await (const { value } of index.scan()) {
							entries.push(value);
						}
						return entries;
					},
				);
				const entries = await idx;
				const names = entries.map((r) => r.fullName).sort();
				expect(names).toEqual(["alice", "bob"]);
			},
			migrations: [
				testUtils.buildMigrations((m) => m.renameColumn("name", "fullName")),
			],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsers(),
		});
	});

	it("addIndex-dropIndex of the same name is a no-op", async () => {
		const m1 = testUtils.buildMigrations((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.age as ColumnLike)]),
		);
		const m2 = testUtils.buildMigrations((m) =>
			m.dropIndex("users_age_idx" as IdxName),
		);

		await testUtils.runMigrationInUpgrade({
			assert: async ({ result }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(1);
				expect(remaining[0]?.name).toBe("users_name_idx" as IdxName);
			},
			migrations: [m1, m2],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsers(),
		});
	});

	it("cascading dropColumn triggers index cleanup and row migration", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(1);
				expect(remaining[0]?.name).toBe("users_score_idx" as IdxName);
				expect(
					await adapter.schema.hasIndex({
						name: "users_score_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				const rows = await testUtils.readAllRows(adapter, testUtils.TABLE_NAME);
				expect(rows[0]?.score).toBe(100);
				expect("name" in (rows[0] as StorageTableRow)).toBe(false);
			},
			migrations: [
				testUtils.buildMigrations((m) => {
					m.dropColumn("name");
					m.addColumn("score", number(), 100);
					m.addIndex((cols, { index }) => [
						index().on(cols.score as ColumnLike),
					]);
				}),
			],
			seedRows: testUtils.seedAlice(),
			table: testUtils.freshUsers(),
		});
	});

	it("dropIndex(X) → addIndex(Y) works across migrations", async () => {
		const m1 = testUtils.buildMigrations((m) =>
			m.dropIndex("users_name_age_idx" as IdxName),
		);
		const m2 = testUtils.buildMigrations((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.age as ColumnLike)]),
		);

		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(2);

				const newIdx = remaining.find(
					(sk) => sk.type === IdxBuilderTypeEnum.Idx && sk.name.includes("age"),
				);
				expect(newIdx).toBeDefined();
				// biome-ignore lint/style/noNonNullAssertion: <asserted earlier>
				expect(getFullKeyPathFromColumnLike(newIdx!.columnLikes[0])).toBe(
					"age",
				);

				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "users_age_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_age_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(false);
			},
			migrations: [m1, m2],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsersWithCompositeIndex(),
		});
	});

	it("addIndex throws when the name already exists in the original schema", async () => {
		// The driver wraps all onUpgrade errors into AdapterError with the
		// original in .cause.
		let caught: unknown = null;
		try {
			await testUtils.runMigrationInUpgrade({
				migrations: [
					testUtils.buildMigrations((m) =>
						m.addIndex((cols, { index }) => [
							index().on(cols.name as ColumnLike),
						]),
					),
				],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		} catch (e) {
			caught = e;
		}
		expect(caught).toBeInstanceOf(DrizzlidbError);
		expect((caught as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.AdapterError,
		);
		const cause = (caught as DrizzlidbError).cause;
		expect(cause).toBeInstanceOf(DrizzlidbError);
		expect((cause as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.MigrationError,
		);
		expect((cause as DrizzlidbError).message).toContain(
			"already exists and cannot be overwritten",
		);
	});

	it("addIndex throws when the same name is added twice in one migration", async () => {
		// Two builders producing the same derived name in a single addIndex
		// callback must throw on the second.
		let caught: unknown = null;
		try {
			await testUtils.runMigrationInUpgrade({
				migrations: [
					testUtils.buildMigrations((m) =>
						m.addIndex((cols, { index }) => [
							index().on(cols.age as ColumnLike),
							index().on(cols.age as ColumnLike),
						]),
					),
				],
				seedRows: testUtils.seedAliceBob(),
				table: testUtils.freshUsers(),
			});
		} catch (e) {
			caught = e;
		}
		expect(caught).toBeInstanceOf(DrizzlidbError);
		expect((caught as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.AdapterError,
		);
		const cause = (caught as DrizzlidbError).cause;
		expect(cause).toBeInstanceOf(DrizzlidbError);
		expect((cause as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.MigrationError,
		);
		expect((cause as DrizzlidbError).message).toContain(
			"already exists and cannot be overwritten",
		);
	});

	it("dropIndex on a non-existent name is a silent no-op", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "nonexistent_idx" as IdxName,
						table: testUtils.TABLE_NAME,
					}),
				).toBe(false);
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.dropIndex("nonexistent_idx" as IdxName),
				),
			],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsers(),
		});
	});
});
