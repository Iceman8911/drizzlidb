import { describe, expect, it } from "bun:test";
import type { StorageTableRow } from "@/adapter/base";
import { bigint, number, serial, string } from "@/column";
import {
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
} from "@/column/base";
import { createMockTableReference } from "@/column/shared/test-util";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { createTable } from "@/table/table";
import { MigrationBuilder } from "./builder";
import testUtils from "./test-utils";

describe("comprehensive runtime gaps", () => {
	it("alterColumn preserve rewires the index column-like to the new column instance", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rebuilt = [...result.secondaryKeyMap.values()];
				expect(rebuilt).toHaveLength(1);
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				const nameIdx = rebuilt[0]!;
				const newColumn = result.columns.name;
				// biome-ignore lint/style/noNonNullAssertion: <index preserved, so the column exists>
				expect(getColumnFromColumnLike(nameIdx.columnLikes[0]!)).toBe(
					// biome-ignore lint/style/noNonNullAssertion: <index preserved, so the column exists>
					newColumn!,
				);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.alterColumn("name", string().nullable(), (old: unknown) =>
						old ? (old as string) : null,
					),
				),
			],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsers(),
		});
	});

	it("alterColumn on a column inside a composite index drops/recreates it", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(2);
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
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.alterColumn("name", string().nullable(), (old: unknown) =>
						old ? (old as string) : null,
					),
				),
			],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsersWithCompositeIndex(),
		});
	});

	it("renameColumn of the 2nd leg of a composite index rewires that leg only", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ result }) => {
				const composite = [...result.secondaryKeyMap.values()].find(
					(sk) => sk.columnLikes.length === 2,
				);
				expect(composite).toBeDefined();
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				expect(getFullKeyPathFromColumnLike(composite!.columnLikes[0])).toBe(
					"name",
				);
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				expect(getFullKeyPathFromColumnLike(composite!.columnLikes[1]!)).toBe(
					"yearsOld",
				);
			},
			migrations: [
				testUtils.buildMigrations((m) => m.renameColumn("age", "yearsOld")),
			],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsersWithCompositeIndex(),
		});
	});

	it("addIndex after a prior rename references the new column name", async () => {
		const m1 = testUtils.buildMigrations((m) =>
			m.renameColumn("name", "fullName"),
		);
		const m2 = testUtils.buildMigrations((m) =>
			// biome-ignore lint/style/noNonNullAssertion: <I'm sure it exists>
			m.addIndex((cols, { index }) => [index().on(cols.fullName!)]),
		);

		await testUtils.runMigrationInUpgrade({
			assert: async ({ result }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(2);
				const newIdx = remaining.find((sk) => sk.name === "users_fullName_idx");
				expect(newIdx).toBeDefined();
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				expect(getFullKeyPathFromColumnLike(newIdx!.columnLikes[0])).toBe(
					"fullName",
				);
			},
			migrations: [m1, m2],
			seedRows: testUtils.seedAliceBob(),
			table: testUtils.freshUsers(),
		});
	});

	it("bigint(indexable) column encodes through addColumn", async () => {
		const table = createTable(
			testUtils.TABLE_NAME,
			{ balance: bigint({ indexable: true }), id: serial() },
			({ id, balance }, { pk, index }) => [pk().on(id), index().on(balance)],
		);

		await testUtils.runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rows = await testUtils.readAllRows(adapter, testUtils.TABLE_NAME);
				expect(rows[0]?.balance).not.toBe(10n);
				expect(
					await adapter.schema.hasIndex({
						name: "users_balance_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.addColumn("balance", bigint({ indexable: true }), 10n),
				),
			],
			seedRows: testUtils.seedAlice(),
			table,
		});
	});

	it("nullable secondary index keeps null rows in storage", async () => {
		const table = createTable(
			testUtils.TABLE_NAME,
			{
				id: serial(),
				name: string(),
				nickname: string().nullable().default(null),
			},
			({ id, name, nickname }, { pk, index }) => [
				pk().on(id),
				index().on(name),
				index().on(nickname),
			],
		);

		await testUtils.runMigrationInUpgrade({
			assert: async ({ adapter, result }) => {
				const rows = await testUtils.readAllRows(adapter, testUtils.TABLE_NAME);
				expect(rows).toHaveLength(2);
				const byId = new Map(rows.map((r) => [r.id, r]));
				expect(byId.get(2)?.nickname).toBeNull();
				expect(
					await adapter.schema.hasIndex({
						name: "users_nickname_idx",
						table: testUtils.TABLE_NAME,
					}),
				).toBe(true);
				expect([...result.secondaryKeyMap.values()]).toHaveLength(2);
			},
			migrations: [],
			seedRows: [
				{ age: 30, id: 1, name: "alice", nickname: "ali" },
				{ age: 25, id: 2, name: "bob", nickname: null },
			],
			table,
		});
	});

	it("addColumn with a computed column omits the stored key", async () => {
		await testUtils.runMigrationInUpgrade({
			assert: async ({ adapter }) => {
				const rows = await testUtils.readAllRows(adapter, testUtils.TABLE_NAME);
				expect(rows).toHaveLength(1);
				expect("computed" in (rows[0] as StorageTableRow)).toBe(false);
			},
			migrations: [
				testUtils.buildMigrations((m) =>
					m.addColumn(
						"computed",
						number().computed((b) => b.from().map(() => 1)),
					),
				),
			],
			seedRows: testUtils.seedAlice(),
			table: testUtils.freshUsers(),
		});
	});

	it("hand-built migration touching a PK column throws a migration error at runtime", async () => {
		const table = testUtils.freshUsers();
		const m = new MigrationBuilder(
			createMockTableReference(),
			new Set<string>(), // no PK names → bypasses the builder-time guard
		);
		m.dropColumn("id");

		await expectToThrowDrizzlidbErrorAsync(() => {
			return testUtils.runMigrationInUpgrade({
				migrations: [m["~build"]()],
				seedRows: testUtils.seedAlice(),
				table,
			});
		}, DrizzlidbErrorCodeEnum.AdapterError);
	});
});
