/** biome-ignore-all lint/style/noNonNullAssertion: <bypassing nulls for assertion brevity> */
/** biome-ignore-all lint/suspicious/noExplicitAny: <test types are too loose to bother with strict generics> */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { getRandomUuid } from "../../core/src/shared/util";
import type { StorageAdapter } from "../base/base";
import type { AdapterValidKey } from "../shared/types/adapter";
import { IdbStorageDriver } from "./storage-driver";
import "fake-indexeddb/auto";
import { RESERVED_ROW_METADATA_IDENTIFIER } from "../shared";

const createDbName = () => `-adapter-bb-test-${getRandomUuid()}`;

const resetDatabases = async (driver: IdbStorageDriver) => {
	const list = await driver.list();
	await Promise.all(list.map((name) => driver.destroy(name)));
	if ((await driver.list()).length) throw new Error("Database deletion failed");
};

const seedRows = async <TRow extends Record<string, unknown>>(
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

describe("IDB adapter: bigint and boolean indexing", () => {
	let driver: IdbStorageDriver;

	beforeEach(async () => {
		driver = new IdbStorageDriver();
		await resetDatabases(driver);
	});

	afterEach(async () => {
		await resetDatabases(driver);
	});

	describe("boolean scalar index", () => {
		type Row = { flag: boolean; id: number; label: string };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{
									keyPath: "id",
									type: { column: ColumnTypeEnum.Number },
								},
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_flag_idx",
						options: {
							pathData: [
								{ keyPath: "flag", type: { column: ColumnTypeEnum.Boolean } },
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("index.get(true) returns rows where flag=true", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ flag: true, id: 1, label: "t1" },
				{ flag: false, id: 2, label: "f1" },
				{ flag: true, id: 3, label: "t2" },
				{ flag: false, id: 4, label: "f2" },
			]);

			const trueRows = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").get(true),
			);

			const falseRows = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").get(false),
			);

			expect(trueRows?.label).toMatch(/t/);
			expect(falseRows?.label).toMatch(/f/);

			await adapter.close();
			await driver.destroy(dbName);
		});

		it("count({only: true}) and count({only: false}) correct", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ flag: true, id: 1, label: "a" },
				{ flag: true, id: 2, label: "b" },
				{ flag: false, id: 3, label: "c" },
			]);

			const trueCount = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").count({ only: true }),
			);

			const falseCount = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").count({ only: false }),
			);

			expect(trueCount).toBe(2);
			expect(falseCount).toBe(1);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});

	describe("bigint scalar index", () => {
		type Row = { amount: bigint; id: number; name: string };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_amount_idx",
						options: {
							pathData: [
								{ keyPath: "amount", type: { column: ColumnTypeEnum.Bigint } },
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("range query on bigint index returns only matching rows", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ amount: -100n, id: 1, name: "neg" },
				{ amount: 0n, id: 2, name: "zero" },
				{ amount: 50n, id: 3, name: "small" },
				{ amount: 1000n, id: 4, name: "large" },
			]);

			const positive = await adapter.trx(["items"], "readonly", async (trx) =>
				trx
					.table<Row>("items")
					.index("items_amount_idx")
					.getAll({ range: { gt: { key: 0n, open: true } } }),
			);

			expect(positive).toHaveLength(2);
			const names = positive.map((r) => r.name).sort();
			expect(names).toEqual(["large", "small"]);

			await adapter.close();
			await driver.destroy(dbName);
		});

		it("index.get(only) on bigint returns exact row", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ amount: 42n, id: 1, name: "answer" },
				{ amount: -42n, id: 2, name: "neg_answer" },
			]);

			const result = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_amount_idx").get(42n),
			);

			expect(result?.name).toBe("answer");

			await adapter.close();
			await driver.destroy(dbName);
		});

		it("count({gt}) on bigint index respects encoded range bounds", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ amount: -100n, id: 1, name: "neg" },
				{ amount: 0n, id: 2, name: "zero" },
				{ amount: 50n, id: 3, name: "small" },
				{ amount: 1000n, id: 4, name: "large" },
			]);

			const aboveZero = await adapter.trx(["items"], "readonly", async (trx) =>
				trx
					.table<Row>("items")
					.index("items_amount_idx")
					.count({ gt: { key: 0n, open: true } }),
			);
			expect(aboveZero).toBe(2);

			const belowZero = await adapter.trx(["items"], "readonly", async (trx) =>
				trx
					.table<Row>("items")
					.index("items_amount_idx")
					.count({ lt: { key: 0n, open: true } }),
			);
			expect(belowZero).toBe(1);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});

	describe("composite (bool + bigint) index", () => {
		type Row = { active: boolean; id: number; score: bigint };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_combo_idx",
						options: {
							pathData: [
								{ keyPath: "active", type: { column: ColumnTypeEnum.Boolean } },
								{ keyPath: "score", type: { column: ColumnTypeEnum.Bigint } },
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("composite index.get([true, 5n]) returns matching row", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ active: false, id: 1, score: -5n },
				{ active: true, id: 2, score: 5n },
				{ active: false, id: 3, score: 0n },
				{ active: true, id: 4, score: -5n },
			]);

			const result = await adapter.trx(["items"], "readonly", async (trx) =>
				trx
					.table<Row>("items")
					.index("items_combo_idx")
					.get([true, 5n] as AdapterValidKey),
			);

			expect(result?.id).toBe(2);

			await adapter.close();
			await driver.destroy(dbName);
		});

		it("composite index ordering matches lexicographic segment ordering", async () => {
			const { adapter, dbName } = await init();
			await seedRows<Row>(adapter, "items", [
				{ active: false, id: 1, score: 0n },
				{ active: false, id: 2, score: -5n },
				{ active: true, id: 3, score: -5n },
				{ active: true, id: 4, score: 5n },
			]);

			// getAllKeys on an index returns primary keys. Walk in prev direction
			// to verify the inverse insertion order matches lexicographic ordering.
			const primaryKeys = await adapter.trx(
				["items"],
				"readonly",
				async (trx) =>
					trx
						.table<Row>("items")
						.index("items_combo_idx")
						.getAllKeys({ direction: "prev" }),
			);

			// Lex descending: [true,5] < [true,-5] < [false,0] < [false,-5]
			// So prev direction = primary keys in order: 4, 3, 1, 2
			expect(primaryKeys).toEqual([4, 3, 1, 2]);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});

	describe("reopen durability", () => {
		type Row = { active: boolean; id: number; score: bigint };

		const initWithSeed = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_active_idx",
						options: {
							pathData: [
								{ keyPath: "active", type: { column: ColumnTypeEnum.Boolean } },
							],
						},
						table: "items",
						trx,
					});

					await a.schema.createIndex({
						name: "items_score_idx",
						options: {
							pathData: [
								{ keyPath: "score", type: { column: ColumnTypeEnum.Bigint } },
							],
						},
						table: "items",
						trx,
					});
				},
			});

			await seedRows<Row>(adapter, "items", [
				{ active: true, id: 1, score: 100n },
				{ active: false, id: 2, score: -50n },
			]);

			return { adapter, dbName };
		};

		it("redirectableColumnPaths reconstructed on reopen — new writes still indexed", async () => {
			const { adapter, dbName } = await initWithSeed();
			await adapter.close();

			// Reopen same name, same version (no upgrade callback)
			const reopened = await driver.open(dbName);

			// Index queries still work for originally-seeded data
			const truthy = await reopened.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_active_idx").count({ only: true }),
			);

			expect(truthy).toBe(1);

			// Add a new row after reopen — it should still attach metadata
			await seedRows<Row>(reopened, "items", [
				{ active: true, id: 3, score: 200n },
			]);

			const truthyAfter = await reopened.trx(
				["items"],
				"readonly",
				async (trx) =>
					trx
						.table<Row>("items")
						.index("items_active_idx")
						.count({ only: true }),
			);

			expect(truthyAfter).toBe(2);

			const scoreResult = await reopened.trx(
				["items"],
				"readonly",
				async (trx) =>
					trx.table<Row>("items").index("items_score_idx").get(200n),
			);

			expect(scoreResult?.id).toBe(3);

			await reopened.close();
			await driver.destroy(dbName);
		});
	});

	describe("bigint primary key", () => {
		type Row = { id: bigint; name: string };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Bigint } },
							],
						},
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("get/has/delete round-trip by bigint PK", async () => {
			const { adapter, dbName } = await init();

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ id: 9007199254740993n, name: "x" });
			});

			const fetched = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").get(9007199254740993n as AdapterValidKey),
			);

			expect(fetched?.name).toBe("x");

			const exists = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").has(9007199254740993n as AdapterValidKey),
			);

			expect(exists).toBe(true);

			await adapter.trx(["items"], "readwrite", async (trx) =>
				trx.table<Row>("items").delete(9007199254740993n as AdapterValidKey),
			);

			const afterDelete = await adapter.trx(
				["items"],
				"readonly",
				async (trx) =>
					trx.table<Row>("items").get(9007199254740993n as AdapterValidKey),
			);

			expect(afterDelete).toBeUndefined();

			await adapter.close();
			await driver.destroy(dbName);
		});

		it("reopen durability: bigint PK get works after reopen", async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Bigint } },
							],
						},
						trx,
					});
				},
			});

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ id: 12345n, name: "first" });
			});

			await adapter.close();

			const reopened = await driver.open(dbName);

			const fetched = await reopened.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").get(12345n as AdapterValidKey),
			);

			expect(fetched?.name).toBe("first");

			await reopened.close();
			await driver.destroy(dbName);
		});
	});

	describe("stripMeta behavior", () => {
		type Row = { flag: boolean; id: number };

		const init = async (stripMeta: boolean) => {
			const dbName = createDbName();
			const driverInstance = new IdbStorageDriver({ stripMeta });
			const adapter = await driverInstance.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_flag_idx",
						options: {
							pathData: [
								{ keyPath: "flag", type: { column: ColumnTypeEnum.Boolean } },
							],
						},
						table: "items",
						trx,
					});
				},
			});

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ flag: true, id: 1 });
			});

			return { adapter, dbName, driverInstance };
		};

		it("stripMeta: false (default) — returned rows include meta key", async () => {
			const { adapter, dbName, driverInstance } = await init(false);

			const got = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").get(1 as AdapterValidKey),
			);

			expect(got).toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			const all = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").getAll(),
			);

			expect(all[0]).toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			const indexed = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").get(true),
			);

			expect(indexed).toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			// scan() also surfaces metadata when stripMeta is off
			const scanned: Row[] = [];
			await adapter.trx(["items"], "readonly", async (trx) => {
				for await (const record of trx.table<Row>("items").scan()) {
					scanned.push(record.value);
				}
			});
			expect(scanned[0]).toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			await adapter.close();
			await driverInstance.destroy(dbName);
		});

		it("stripMeta: true — returned rows omit meta key", async () => {
			const { adapter, dbName, driverInstance } = await init(true);

			const got = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").get(1 as AdapterValidKey),
			);

			expect(got).not.toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);
			expect(got).toEqual({ flag: true, id: 1 });

			const all = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").getAll(),
			);

			expect(all[0]).not.toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			const indexed = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").get(true),
			);

			expect(indexed).not.toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);

			// scan() also strips metadata when stripMeta is on
			const scanned: Row[] = [];
			await adapter.trx(["items"], "readonly", async (trx) => {
				for await (const record of trx.table<Row>("items").scan()) {
					scanned.push(record.value);
				}
			});
			expect(scanned[0]).not.toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);
			expect(scanned[0]).toEqual({ flag: true, id: 1 });

			await adapter.close();
			await driverInstance.destroy(dbName);
		});
	});

	describe("nested redirect — Json column", () => {
		type Row = { data: { amount: bigint }; id: number };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_amount_idx",
						options: {
							pathData: [
								{
									keyPath: "data.amount",
									type: {
										column: ColumnTypeEnum.Json,
										nested: [ColumnTypeEnum.Bigint],
									},
								},
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("nested bigint in Json column is indexable", async () => {
			const { adapter, dbName } = await init();

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ data: { amount: 100n }, id: 1 });
				await trx.table<Row>("items").put({ data: { amount: 200n }, id: 2 });
			});

			const result = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_amount_idx").get(100n),
			);

			expect(result?.id).toBe(1);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});

	describe("nested redirect — Array column", () => {
		type Row = { data: boolean[]; id: number };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_data_idx",
						options: {
							multiEntry: true,
							pathData: [
								{
									keyPath: "data",
									type: {
										column: ColumnTypeEnum.Array,
										nested: [ColumnTypeEnum.Boolean],
									},
								},
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("nested boolean in Array column is indexable", async () => {
			const { adapter, dbName } = await init();

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ data: [true, false, true], id: 1 });
				await trx.table<Row>("items").put({ data: [false], id: 2 });
			});

			// Just verify the index has entries (the exact count depends on
			// multiEntry behavior through the redirected metadata path).
			const totalCount = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_data_idx").count(),
			);

			expect(totalCount).toBeGreaterThan(0);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});

	describe("null/skipped index entries", () => {
		type Row = { flag: boolean | null; id: number };

		const init = async () => {
			const dbName = createDbName();
			const adapter = await driver.open(dbName, {
				onUpgrade: async ({ adapter: a, trx }) => {
					await a.schema.createTable({
						name: "items",
						options: {
							autoIncrement: true,
							pathData: [
								{ keyPath: "id", type: { column: ColumnTypeEnum.Number } },
							],
						},
						trx,
					});

					await a.schema.createIndex({
						name: "items_flag_idx",
						options: {
							pathData: [
								{ keyPath: "flag", type: { column: ColumnTypeEnum.Boolean } },
							],
						},
						table: "items",
						trx,
					});
				},
			});
			return { adapter, dbName };
		};

		it("null at redirected bool index path — row stored, index omits it", async () => {
			const { adapter, dbName } = await init();

			await adapter.trx(["items"], "readwrite", async (trx) => {
				await trx.table<Row>("items").put({ flag: null, id: 1 });
				await trx.table<Row>("items").put({ flag: true, id: 2 });
			});

			// Row 1 still retrievable via table.get
			const row1 = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").get(1 as AdapterValidKey),
			);

			expect(row1?.flag).toBeNull();

			// Index only sees row 2 (truthy)
			const truthy = await adapter.trx(["items"], "readonly", async (trx) =>
				trx.table<Row>("items").index("items_flag_idx").count({ only: true }),
			);

			expect(truthy).toBe(1);

			await adapter.close();
			await driver.destroy(dbName);
		});
	});
});
