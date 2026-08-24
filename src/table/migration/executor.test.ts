import { describe, expect, it } from "bun:test";
import type {
	StorageAdapter,
	StorageTableRow,
	StorageTransaction,
} from "@/adapter/base";
import { MemoryStorageDriver } from "@/adapter/memory";
import {
	array,
	bigint,
	blob,
	boolean,
	bytes,
	date,
	json,
	number,
	serial,
	string,
} from "@/column";
import {
	type Column,
	type ColumnBuilder,
	getFullKeyPathFromColumnLike,
} from "@/column/base";
import { custom } from "@/column/custom";
import type { ColumnLike } from "@/column/shared/column-like";
import type { ColumnBuilderComputedCallbackArgBuilder } from "@/column/shared/computed";
import { createMockTableReference } from "@/column/shared/test-util";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbErrorAsync } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import {
	IdxBuilderTypeEnum,
	type IdxName,
	type SecondaryKeyBuilderResult,
} from "@/table/index-builder";
import { InternalTableEnum } from "@/table/internal/enum";
import {
	type GetInternalTableSchema,
	getInternalTable,
} from "@/table/internal/schema";
import { createTable, MIN_TABLE_VERSION, type Table } from "@/table/table";
import { type Migration, MigrationBuilder } from "./builder";
import {
	executeMigrations,
	rehashMigrationsFromScratch,
	shouldPreserveIndexForAlteredColumnInMigration,
} from "./executor";
import type { MigrationHash } from "./hash";

const TABLE_NAME = "users";

const baseCols = {
	age: number(),
	id: serial(),
	name: string(),
};

const freshUsers = () =>
	createTable(TABLE_NAME, baseCols, ({ id, name }, { pk, index }) => [
		pk().on(id),
		index().on(name),
	]);

const freshUsersWithCompositeIndex = () =>
	createTable(TABLE_NAME, baseCols, ({ id, name, age }, { pk, index }) => [
		pk().on(id),
		index().on(name),
		index().on(name, age),
	]);

const freshUsersWithIndexedBoolean = () =>
	createTable(
		TABLE_NAME,
		{ ...baseCols, active: boolean({ indexable: true }) },
		({ id, name, active }, { pk, index }) => [
			pk().on(id),
			index().on(name),
			index().on(active),
		],
	);

const seedAliceBob = (): StorageTableRow[] => [
	{ age: 30, id: 1, name: "alice" },
	{ age: 25, id: 2, name: "bob" },
];

const seedAlice = (): StorageTableRow[] => [{ age: 30, id: 1, name: "alice" }];

type SeedMeta = {
	/** The persisted version, simulating a reopen after prior migrations ran. */
	version: number;
	/** Persisted `verifyMigration` flag. Defaults to `verifyHash` from RunOpts. */
	verify?: boolean;
	/** Persisted migration hashes for mismatch/reopen tests. Defaults to `[]`. */
	hashes?: ReadonlyArray<MigrationHash>;
	/** Defaults to 0. */
	appliedAtMs?: number;
};

type RunOpts = {
	table: Table;
	migrations: ReadonlyArray<Migration>;
	/** Whether executeMigrations computes & verifies hashes. Defaults to `true`. */
	verifyHash?: boolean;
	seedRows?: StorageTableRow[];
	/** Pre-seed persisted TableMeta to simulate a prior open. Omit entirely for brand-new DB. */
	seedMeta?: SeedMeta;
	preExistingSks?: ReadonlyArray<SecondaryKeyBuilderResult>;
	assert?: (args: {
		result: {
			columns: Record<string, unknown>;
			secondaryKeyMap: ReadonlyMap<
				IdxName,
				Readonly<SecondaryKeyBuilderResult>
			>;
			version: number;
		};
		adapter: StorageAdapter;
		trx: StorageTransaction;
	}) => Promise<void> | void;
};

const runMigrationInUpgrade = async (opts: RunOpts): Promise<void> => {
	const driver = new MemoryStorageDriver();
	const verifyHash = opts.verifyHash ?? true;
	const dbName = `executor-test-${crypto.randomUUID()}`;
	try {
		await driver.open(dbName, {
			onUpgrade: async ({ adapter, trx }) => {
				await adapter.schema.createTable({
					name: opts.table.name,
					options: { autoIncrement: true, pathData: ["id"] },
					trx,
				});

				// `executeMigrations` persists version metadata to the internal
				// TableMeta store, so it must exist before migration runs.
				// (Mirrors DrizzlidbDatabase.#initializeInternalTables.)
				for (const internalTableName of InternalTableEnum.$.values()) {
					const pk: GetInternalTableSchema<typeof internalTableName>["pk"] =
						"name";

					await adapter.schema.createTable({
						name: internalTableName,
						options: { pathData: [pk] },
						trx,
					});
				}

				// Optionally pre-seed persisted TableMeta to simulate a reopen
				// after prior migrations already ran.
				if (opts.seedMeta) {
					await getInternalTable(InternalTableEnum.TableMeta, trx).put({
						appliedAtMs: opts.seedMeta.appliedAtMs ?? 0,
						libraryVersion: 1,
						migrationHashes: opts.seedMeta.hashes ?? [],
						name: opts.table.name,
						verifyMigration: opts.seedMeta.verify ?? verifyHash,
						version: opts.seedMeta.version,
					});
				}

				const skMapForExec = new Map<
					IdxName,
					Readonly<SecondaryKeyBuilderResult>
				>();
				const allSks: SecondaryKeyBuilderResult[] = [];
				for (const sk of opts.table.skMap.values()) {
					skMapForExec.set(sk.name, sk);
					allSks.push(sk);
				}
				for (const sk of opts.preExistingSks ?? []) {
					skMapForExec.set(sk.name, sk);
					allSks.push(sk);
				}
				for (const sk of allSks) {
					await adapter.schema.createIndex({
						name: sk.name,
						options: {
							multiEntry: sk.type === IdxBuilderTypeEnum.MultiEntry,
							pathData: [
								getFullKeyPathFromColumnLike(sk.columnLikes[0]),
								...sk.columnLikes.slice(1).map(getFullKeyPathFromColumnLike),
							],
							unique: sk.type === IdxBuilderTypeEnum.Uniq,
						},
						table: opts.table.name,
						trx,
					});
				}

				if (opts.seedRows) {
					const store = trx.table<StorageTableRow>(opts.table.name);
					for (const row of opts.seedRows) await store.put(row);
				}

				const { columnRecord_, secondaryKeyMap_, version_ } =
					await executeMigrations({
						adapter_: adapter,
						migrations_: opts.migrations,
						primaryKey_: opts.table.pk,
						secondaryKeyMap_: skMapForExec,
						table_: opts.table,
						trx_: trx,
						verifyHash_: verifyHash,
					});

				await opts.assert?.({
					adapter,
					result: {
						columns: columnRecord_,
						secondaryKeyMap: secondaryKeyMap_,
						version: version_,
					},
					trx,
				});
			},
		});
	} finally {
		await driver.destroy(dbName);
	}
};

const readAllRows = async (
	adapter: StorageAdapter,
	tableName: string,
): Promise<StorageTableRow[]> =>
	adapter.trx([tableName], "readonly", async (trx) => {
		const out: StorageTableRow[] = [];
		for await (const { value } of trx.table<StorageTableRow>(tableName).scan())
			out.push(value);
		return out;
	});

/** Reads the persisted TableMeta record for the user table. */
const readTableMeta = async (
	adapter: StorageAdapter,
): Promise<Record<string, unknown> | undefined> =>
	adapter.trx([InternalTableEnum.TableMeta], "readonly", async (trx) =>
		getInternalTable(InternalTableEnum.TableMeta, trx).get(TABLE_NAME),
	);

const buildMigrations = (
	build: (m: MigrationBuilder) => void,
	table = createMockTableReference(TABLE_NAME),
	pkColumnNames = new Set<string>(["id"]),
): Migration => {
	const m = new MigrationBuilder(table, pkColumnNames);
	build(m);
	return m["~build"]();
};

const buildColumn = (
	builder: ColumnBuilder,
	name = "col",
	table = createMockTableReference(TABLE_NAME),
): Column => builder["~build"](table, name);

const freshBuilder = (type: ColumnTypeEnum): ColumnBuilder => {
	switch (type) {
		case ColumnTypeEnum.String:
			return string();
		case ColumnTypeEnum.Number:
			return number();
		case ColumnTypeEnum.Boolean:
			return boolean();
		case ColumnTypeEnum.Date:
			return date();
		case ColumnTypeEnum.Bigint:
			return bigint();
		case ColumnTypeEnum.Bytes:
			return bytes();
		case ColumnTypeEnum.Blob:
			return blob();
		case ColumnTypeEnum.Array:
			return array();
		case ColumnTypeEnum.Json:
			return json();
		case ColumnTypeEnum.Custom:
			return custom<string, string>({
				decode: (v) => v,
				encode: (v) => v,
				isDecoded: () => true,
			});
		default:
			return string();
	}
};

const builtColumn = (type: ColumnTypeEnum, computed = false): Column => {
	const builder = freshBuilder(type);
	if (computed)
		builder.computed((b: ColumnBuilderComputedCallbackArgBuilder) =>
			b.from().map(() => "x"),
		);
	return buildColumn(builder);
};

describe("shouldPreserveIndexForAlteredColumnInMigration type matrix", () => {
	const cases = [
		{
			expected: true,
			label: "string → string",
			newT: ColumnTypeEnum.String,
			oldT: ColumnTypeEnum.String,
		},
		{
			expected: true,
			label: "number → number",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: true,
			label: "date → date",
			newT: ColumnTypeEnum.Date,
			oldT: ColumnTypeEnum.Date,
		},
		{
			expected: true,
			label: "bytes → bytes",
			newT: ColumnTypeEnum.Bytes,
			oldT: ColumnTypeEnum.Bytes,
		},
		{
			expected: true,
			label: "array → array",
			newT: ColumnTypeEnum.Array,
			oldT: ColumnTypeEnum.Array,
		},
		{
			expected: false,
			label: "number → string",
			newT: ColumnTypeEnum.String,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "string → number",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.String,
		},
		{
			expected: false,
			label: "number → array (multiEntry flip)",
			newT: ColumnTypeEnum.Array,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "array → number (multiEntry degrade)",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.Array,
		},
		{
			expected: false,
			label: "number → json",
			newT: ColumnTypeEnum.Json,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "number → custom",
			newT: ColumnTypeEnum.Custom,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "json → json",
			newT: ColumnTypeEnum.Json,
			oldT: ColumnTypeEnum.Json,
		},
		{
			expected: false,
			label: "custom → custom",
			newT: ColumnTypeEnum.Custom,
			oldT: ColumnTypeEnum.Custom,
		},
		{
			expected: false,
			label: "boolean → boolean (non-indexable)",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: false,
			label: "bigint → bigint (non-indexable)",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
		{
			expected: false,
			label: "blob → blob",
			newT: ColumnTypeEnum.Blob,
			oldT: ColumnTypeEnum.Blob,
		},
	] as const;

	for (const { label, oldT, newT, expected } of cases) {
		it(label, () => {
			expect(
				shouldPreserveIndexForAlteredColumnInMigration(
					builtColumn(oldT),
					builtColumn(newT),
				),
			).toBe(expected);
		});
	}

	it("drops when the new column becomes computed, regardless of type equality", () => {
		expect(
			shouldPreserveIndexForAlteredColumnInMigration(
				builtColumn(ColumnTypeEnum.String),
				builtColumn(ColumnTypeEnum.String, true),
			),
		).toBe(false);
	});
});

describe("shouldPreserveIndexForAlteredColumnInMigration codec", () => {
	const buildIndexable = (type: ColumnTypeEnum): Column =>
		type === ColumnTypeEnum.Boolean
			? buildColumn(boolean({ indexable: true }))
			: buildColumn(bigint({ indexable: true }));

	const cases = [
		{
			expected: true,
			label: "boolean(indexable) → boolean(indexable)",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: true,
			label: "bigint(indexable) → bigint(indexable)",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
		{
			expected: false,
			label: "boolean(indexable) → boolean()",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: false,
			label: "bigint(indexable) → bigint()",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
	] as const;

	for (const { label, oldT, newT, expected } of cases) {
		it(label, () => {
			expect(
				shouldPreserveIndexForAlteredColumnInMigration(
					buildIndexable(oldT),
					expected ? buildIndexable(newT) : builtColumn(newT),
				),
			).toBe(expected);
		});
	}
});

describe("executeMigrations", () => {
	describe("version & lifecycle", () => {
		it("is a no-op when migrations.length brings version to currentVersion", async () => {
			await runMigrationInUpgrade({
				assert: ({ result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION); // 1 + 0 = 1
				},
				migrations: [],
				table: freshUsers(),
			});
		});

		it("throws when currentVersion exceeds migration target", async () => {
			await expectToThrowDrizzlidbErrorAsync(
				() =>
					runMigrationInUpgrade({
						// No migrations defined: target version is MIN_TABLE_VERSION.
						// Persisted meta says v5, so currentVersion (5) > target (1).
						migrations: [],
						seedMeta: { version: 5 },
						seedRows: seedAlice(),
						table: freshUsers(),
					}),
				// The executor throws a migration error which the driver wraps as
				// AdapterError at the onUpgrade boundary.
				DrizzlidbErrorCodeEnum.AdapterError,
			);
		});

		it("slices pending migrations from currentVersion (skips already-run ones)", async () => {
			// m1 and m2 touch independent columns so slicing is verifiable.
			// Seeding meta version 2 means m1 already ran, so only m2 executes.
			const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
			const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));

			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await readAllRows(adapter, TABLE_NAME);
					// m2 ran: every row gained "level".
					expect(rows.every((r: StorageTableRow) => r.level === 100)).toBe(
						true,
					);
					// m1 was skipped: "score" was never added by this run.
					expect(rows.some((r: StorageTableRow) => "score" in r)).toBe(false);
				},
				migrations: [m1, m2],
				seedMeta: { version: 2 },
				seedRows: seedAliceBob(),
				table: freshUsers(),
				// Hash verification is off: this test only checks version-slicing
				verifyHash: false,
			});
		});

		it("persists the version even when the table has zero rows", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows).toHaveLength(0);

					const metaRecord = await readTableMeta(adapter);
					expect(metaRecord?.version).toBe(MIN_TABLE_VERSION + 1);
				},
				// no seedRows
				migrations: [buildMigrations((m) => m.addColumn("score", number(), 0))],
				table: freshUsers(),
			});
		});

		it("falls back to MIN_TABLE_VERSION when no persisted meta exists (brand-new database)", async () => {
			await runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 2);
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(
						rows.every((r: StorageTableRow) => "score" in r && "level" in r),
					).toBe(true);
				},
				migrations: [
					buildMigrations((m) => m.addColumn("score", number(), 0)),
					buildMigrations((m) => m.addColumn("level", number(), 100)),
				],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});
	});

	describe("column operations", () => {
		describe("addColumn", () => {
			it("backfills every existing row with a static value", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.secondaryKeyMap.size).toBe(1);
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.every((r: StorageTableRow) => r.role === "user")).toBe(
							true,
						);
					},
					migrations: [
						buildMigrations((m) => m.addColumn("role", string(), "user")),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("backfills via a callback that sees the source row", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows).toEqual(
							expect.arrayContaining([
								expect.objectContaining({ name: "alice", upper: "ALICE" }),
								expect.objectContaining({ name: "bob", upper: "BOB" }),
							]),
						);
					},
					migrations: [
						buildMigrations((m) =>
							m.addColumn("upper", string(), (sourceRow) =>
								(sourceRow as { name: string }).name.toUpperCase(),
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("decodes encoded source values before handing them to the backfill callback", async () => {
				let captured: unknown;
				await runMigrationInUpgrade({
					assert: async () => {
						expect(captured).toBe(true); // not 1
					},
					migrations: [
						buildMigrations((m) =>
							m.addColumn("flag", boolean(), (sourceRow) => {
								captured = (sourceRow as { active: unknown }).active;
								return true;
							}),
						),
					],
					seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
					table: freshUsersWithIndexedBoolean(),
				});
			});

			it("throws when the column already exists in a row", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) => m.addColumn("name", string(), "x")),
							],
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("dropColumn", () => {
			it("strips the column from every row", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
						expect(rows.every((r: StorageTableRow) => "id" in r)).toBe(true);
					},
					migrations: [buildMigrations((m) => m.dropColumn("name"))],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("drops multiple columns in a single op", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(
							rows.every(
								(r: StorageTableRow) => !("name" in r) && !("age" in r),
							),
						).toBe(true);
						expect(rows.every((r: StorageTableRow) => "id" in r)).toBe(true);
					},
					migrations: [buildMigrations((m) => m.dropColumn("name", "age"))],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("throws when dropping a primary-key column (build-time invariant)", async () => {
				// NOTE: MigrationBuilder validates PK drop at build time, throwing InvalidSchema.
				// This happens before onUpgrade, so the error is NOT wrapped as AdapterError.
				await expectToThrowDrizzlidbErrorAsync(() => {
					buildMigrations((m) => m.dropColumn("id"));
					return Promise.resolve();
				}, DrizzlidbErrorCodeEnum.InvalidSchema);
			});
		});

		describe("renameColumn", () => {
			it("moves the stored value to the new key on every row", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
						expect(rows.map((r: StorageTableRow) => r.fullName).sort()).toEqual(
							["alice", "bob"],
						);
					},
					migrations: [
						buildMigrations((m) => m.renameColumn("name", "fullName")),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("throws when the source column is missing from the evolving schema", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) => m.renameColumn("missing", "x")),
							],
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});

		describe("alterColumn", () => {
			it("maps old values through the user transform", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.map((r: StorageTableRow) => r.name).sort()).toEqual([
							"ALICE",
							"BOB",
						]);
					},
					migrations: [
						buildMigrations((m) =>
							m.alterColumn("name", string(), (oldColumnData: unknown) =>
								String(oldColumnData).toUpperCase(),
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("preserves values as-is when no transform is supplied", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.map((r: StorageTableRow) => r.name).sort()).toEqual([
							"alice",
							"bob",
						]);
					},
					migrations: [
						buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().nullable(),
								(old) => old as string | null,
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("decodes encoded values before handing them to the transform", async () => {
				let captured: unknown;
				await runMigrationInUpgrade({
					assert: async () => {
						expect(captured).toBe(true); // not 1
					},
					migrations: [
						buildMigrations((m) =>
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
					table: freshUsersWithIndexedBoolean(),
				});
			});

			it("throws when the column doesn't exist in the evolving schema", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) =>
									m.alterColumn("missing", string(), String),
								),
							],
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("discards the old stored value when altering to a computed column (row loses the key)", async () => {
				// Computed columns derive at read time; the executor early-returns `rest`
				// and skips the transform.
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(rows.every((r: StorageTableRow) => !("name" in r))).toBe(
							true,
						);
					},
					migrations: [
						buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().computed((b) => b.from().map(() => "derived")),
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("surfaces ~onInsert validation failure as an adapter error", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) =>
									m.alterColumn(
										"name",
										string(),
										() => 123 as unknown as string,
									),
								),
							],
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});
		});
	});

	describe("index side-effects", () => {
		describe("addIndex", () => {
			it("creates the index against existing rows (IDB auto-backfills)", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						// pre-existing name idx + new age idx = 2
						expect([...result.secondaryKeyMap.values()]).toHaveLength(2);
					},
					migrations: [
						buildMigrations((m) =>
							m.addIndex((cols, { index }) => [
								index().on(cols.age as ColumnLike),
							]),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("refuses to add a primary-key index", async () => {
				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) =>
									m.addIndex((_cols, { pk }) => [pk().on(freshUsers().c.id)]),
								),
							],
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("creates multiple indexes declared in a single op", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						// pre-existing name idx + two new = 3
						expect([...result.secondaryKeyMap.values()]).toHaveLength(3);
						expect(
							await adapter.schema.hasIndex({
								name: "users_age_idx",
								table: TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: TABLE_NAME,
							}),
						).toBe(true);
					},
					migrations: [
						buildMigrations((m) =>
							m.addIndex((cols, { index }) => [
								index().on(cols.age as ColumnLike),
								index().on(cols.name as ColumnLike, cols.age as ColumnLike),
							]),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});
		});

		describe("dropIndex", () => {
			it("removes the named index from the adapter and the in-memory map", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [
						buildMigrations((m) => m.dropIndex("users_name_idx" as IdxName)),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});
		});

		describe("dropColumn index cleanup", () => {
			it("drops related secondary indexes from adapter AND in-memory map", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [buildMigrations((m) => m.dropColumn("name"))],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("drops the touched composite, preserves the unrelated single", async () => {
				// `age` backs the composite `users_name_age_idx` but not `users_name_idx`.
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const remaining = [...result.secondaryKeyMap.values()].map(
							(sk) => sk.name,
						);
						expect(remaining).toEqual(["users_name_idx" as IdxName]);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [buildMigrations((m) => m.dropColumn("age"))],
					seedRows: seedAliceBob(),
					table: freshUsersWithCompositeIndex(),
				});
			});

			it("drops both single and composite indexes when a shared column is dropped", async () => {
				// `name` backs `users_name_idx` and the composite `users_name_age_idx`.
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(false);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: TABLE_NAME,
							}),
						).toBe(false);
					},
					migrations: [buildMigrations((m) => m.dropColumn("name"))],
					seedRows: seedAliceBob(),
					table: freshUsersWithCompositeIndex(),
				});
			});
		});

		describe("renameColumn index rebuild", () => {
			it("rebuilds related indexes to reference the new name", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
						// biome-ignore lint/style/noNonNullAssertion: asserted toHaveLength(1) above
						const rebuilt = [...result.secondaryKeyMap.values()][0]!;
						expect(rebuilt.columnLikes[0]).toMatchObject({ name: "fullName" });
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(true);
					},
					migrations: [
						buildMigrations((m) => m.renameColumn("name", "fullName")),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("rebuilds a composite index, swapping the renamed leg in place", async () => {
				// `name` backs both `users_name_idx` and the composite `users_name_age_idx`.
				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						const rebuilt = [...result.secondaryKeyMap.values()];
						expect(rebuilt).toHaveLength(2);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_idx",
								table: TABLE_NAME,
							}),
						).toBe(true);
						expect(
							await adapter.schema.hasIndex({
								name: "users_name_age_idx",
								table: TABLE_NAME,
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
						buildMigrations((m) => m.renameColumn("name", "fullName")),
					],
					seedRows: seedAliceBob(),
					table: freshUsersWithCompositeIndex(),
				});
			});

			it("updates the rebuilt index path to reference the renamed column", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
						// biome-ignore lint/style/noNonNullAssertion: asserted toHaveLength(1) above
						const rebuilt = [...result.secondaryKeyMap.values()][0]!;
						expect(getFullKeyPathFromColumnLike(rebuilt.columnLikes[0])).toBe(
							"fullName",
						);
					},
					migrations: [
						buildMigrations((m) => m.renameColumn("name", "fullName")),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("renames the column in pre-existing rows while leaving absent (sparse) keys untouched", async () => {
				const sparseSeed: StorageTableRow[] = [
					{ age: 30, id: 1, name: "alice" },
					{ age: 25, id: 2 }, // never had `name` (written under an older schema)
				];

				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const rows = await readAllRows(adapter, TABLE_NAME);
						const byId = new Map(rows.map((r) => [r.id, r]));
						expect(byId.get(1)?.fullName).toBe("alice");
						expect("name" in (byId.get(1) as StorageTableRow)).toBe(false);
						expect("fullName" in (byId.get(2) as StorageTableRow)).toBe(false);
					},
					migrations: [
						buildMigrations((m) => m.renameColumn("name", "fullName")),
					],
					seedRows: sparseSeed,
					table: freshUsers(),
				});
			});
		});

		describe("shouldPreserveIndex integration", () => {
			it("keeps the index on same-type cfg-only alter (string → string with .nullable())", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
					},
					migrations: [
						buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().nullable(),
								(old) => old as string | null,
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("drops the index on type change (string → number)", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
					},
					migrations: [
						buildMigrations((m) => m.alterColumn("name", number(), () => 0)),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});

			it("drops the index when the new column becomes computed", async () => {
				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect([...result.secondaryKeyMap.values()]).toHaveLength(0);
					},
					migrations: [
						buildMigrations((m) =>
							m.alterColumn(
								"name",
								string().computed((b) => b.from().map(() => "x")),
							),
						),
					],
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});
		});
	});

	describe("decode & codec contracts", () => {
		it("always encodes an indexable column even when the index is added in the same migration as addColumn", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows).toHaveLength(1);
					expect(rows[0]?.flagRaw).toBe(1);
					expect(rows[0]?.flagRaw).not.toBe(true);
				},
				migrations: [
					buildMigrations((m) => {
						m.dropColumn("name");
						m.addColumn("flagRaw", boolean({ indexable: true }), true);
						m.addIndex((cols, { index }) => [
							index().on(cols.flagRaw as ColumnLike),
						]);
					}),
				],
				seedRows: [seedAlice()[0] as StorageTableRow],
				table: freshUsers(),
			});
		});

		it("stores the raw userland value when addColumn targets a non-indexable column", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows[0]?.flag).toBe(true);
					expect(rows[0]?.flag).not.toBe(1);
				},
				migrations: [
					buildMigrations((m) => m.addColumn("flag", boolean(), true)),
				],
				seedRows: seedAlice(),
				table: freshUsers(),
			});
		});

		it("re-encodes the stored value when alterColumn rewrites an indexed indexable column", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows[0]?.active).toBe(1);
					expect(rows[0]?.active).not.toBe(true);
				},
				migrations: [
					buildMigrations((m) =>
						m.alterColumn(
							"active",
							boolean({ indexable: true }),
							(oldColumnData) => Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: freshUsersWithIndexedBoolean(),
			});
		});

		it("drops the index and secondary-key entry when alterColumn removes the codec", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(
						await adapter.schema.hasIndex({
							name: "users_active_idx",
							table: TABLE_NAME,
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
					buildMigrations((m) =>
						m.alterColumn("active", boolean(), (oldColumnData) =>
							Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: freshUsersWithIndexedBoolean(),
			});
		});

		it("keeps the index and secondary-key entry when alterColumn retains the codec", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(
						await adapter.schema.hasIndex({
							name: "users_active_idx",
							table: TABLE_NAME,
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
					buildMigrations((m) =>
						m.alterColumn(
							"active",
							boolean({ indexable: true }),
							(oldColumnData) => Boolean(oldColumnData),
						),
					),
				],
				seedRows: [{ active: 1, age: 30, id: 1, name: "alice" }],
				table: freshUsersWithIndexedBoolean(),
			});
		});
	});

	describe("multi-migration composition", () => {
		it("threads schema forward across migrations in declared order", async () => {
			const m1 = buildMigrations((m) => m.addColumn("count", number(), 1));
			const m2 = buildMigrations((m) => m.renameColumn("count", "hits"));
			const m3 = buildMigrations((m) =>
				m.alterColumn(
					"hits",
					number(),
					(oldColumnData) => Number(oldColumnData) + 10,
				),
			);

			await runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 3); // 4
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows.every((r: StorageTableRow) => r.hits === 11)).toBe(true);
				},
				migrations: [m1, m2, m3],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});

		it("runs multiple ops in a single migration sequentially against the evolving schema", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows.every((r: StorageTableRow) => !("a" in r))).toBe(true);
					expect(rows.every((r: StorageTableRow) => r.b === 2)).toBe(true);
				},
				migrations: [
					buildMigrations((m) => {
						m.addColumn("a", number(), 1);
						m.addColumn("b", number(), 2);
						m.dropColumn("a");
					}),
				],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});

		it("chains add → alter → drop across multiple migrations, threading data forward", async () => {
			const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
			const m2 = buildMigrations((m) =>
				m.alterColumn(
					"score",
					number(),
					(oldColumnData) => Number(oldColumnData) + 5,
				),
			);
			const m3 = buildMigrations((m) => m.dropColumn("score"));

			await runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 3);
					const rows = await readAllRows(adapter, TABLE_NAME);
					expect(rows.every((r: StorageTableRow) => !("score" in r))).toBe(
						true,
					);
					expect(rows).toHaveLength(2);
				},
				migrations: [m1, m2, m3],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});

		it("threads the evolving index map across migrations (m1 adds an index, m2 drops the column it touched)", async () => {
			const m1 = buildMigrations((m) => {
				m.addColumn("score", number(), 0);
				m.addIndex((cols, { index }) => [index().on(cols.score as ColumnLike)]);
			});
			const m2 = buildMigrations((m) => m.dropColumn("score"));

			await runMigrationInUpgrade({
				assert: async ({ result, adapter }) => {
					// Only `users_name_idx` should remain.
					expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
					expect(
						await adapter.schema.hasIndex({
							name: "users_score_idx",
							table: TABLE_NAME,
						}),
					).toBe(false);
					expect(
						await adapter.schema.hasIndex({
							name: "users_name_idx",
							table: TABLE_NAME,
						}),
					).toBe(true);
				},
				migrations: [m1, m2],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});
	});

	describe("persistence & metadata", () => {
		it("persists the resulting version into the TableMeta store for the next reopen", async () => {
			await runMigrationInUpgrade({
				assert: async ({ adapter, result }) => {
					expect(result.version).toBe(MIN_TABLE_VERSION + 2);

					const metaRecord = await readTableMeta(adapter);
					expect(metaRecord?.version).toBe(MIN_TABLE_VERSION + 2);
					expect(metaRecord?.name).toBe(TABLE_NAME);
					expect(typeof metaRecord?.appliedAtMs).toBe("number");
				},
				migrations: [
					buildMigrations((m) => m.addColumn("score", number(), 0)),
					buildMigrations((m) => m.addColumn("level", number(), 100)),
				],
				seedRows: seedAliceBob(),
				table: freshUsers(),
			});
		});

		it("writes a current appliedAtMs (not a stale zero) on migration", async () => {
			const before = Date.now();
			await runMigrationInUpgrade({
				assert: async ({ adapter }) => {
					const metaRecord = await readTableMeta(adapter);
					expect(metaRecord?.appliedAtMs).toBeGreaterThanOrEqual(before);
					expect(metaRecord?.appliedAtMs).toBeLessThanOrEqual(Date.now());
				},
				migrations: [buildMigrations((m) => m.addColumn("score", number(), 0))],
				seedRows: seedAlice(),
				table: freshUsers(),
			});
		});
	});

	describe("hash verification & toggle", () => {
		describe("true → true (verification on throughout)", () => {
			it("computes and persists hashes for a new migration", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						expect(meta?.verifyMigration).toBe(true);
						expect(meta?.migrationHashes).toHaveLength(1);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)[0],
						).toHaveLength(1);
					},
					migrations: [
						buildMigrations((m) => m.addColumn("score", number(), 0)),
					],
					seedRows: seedAlice(),
					table: freshUsers(),
				});
			});

			it("detects a tampered already-applied migration and throws", async () => {
				const m1Valid = buildMigrations((m) =>
					m.addColumn("score", number(), 0),
				);
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1Valid],
				});

				await expectToThrowDrizzlidbErrorAsync(
					() =>
						runMigrationInUpgrade({
							migrations: [
								buildMigrations((m) => m.addColumn("level", number(), 100)),
							],
							seedMeta: {
								hashes: expectedHashes,
								verify: true,
								version: MIN_TABLE_VERSION + 1,
							},
							seedRows: seedAlice(),
							table: freshUsers(),
						}),
					DrizzlidbErrorCodeEnum.AdapterError,
				);
			});

			it("does not throw when previous migrations match their persisted hashes", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: seedAlice(),
					table: freshUsers(),
				});
			});

			it("accumulates hashes across a reopen-with-new-migration cycle", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await readTableMeta(adapter);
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
					seedRows: seedAliceBob(),
					table: freshUsers(),
				});
			});
		});

		describe("false → true (enable, triggers rehashMigrationsFromScratch)", () => {
			it("rehashes all migrations as a new baseline when transitioning false → true", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await readTableMeta(adapter);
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
					seedRows: seedAliceBob(),
					table: freshUsers(),
					// Current code says true; persisted says false → triggers rehash
					verifyHash: true,
				});
			});

			it("false → true with no new migrations (the previously-stuck P0 case)", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await readTableMeta(adapter);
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
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: true,
				});
			});

			it("false → true with a new migration appended", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));
				const m3 = buildMigrations((m) =>
					m.addColumn("email", string(), "default@x.com"),
				);

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 3);
						const rows = await readAllRows(adapter, TABLE_NAME);
						expect(
							rows.every((r: StorageTableRow) => r.email === "default@x.com"),
						).toBe(true);
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toHaveLength(3);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1, m2, m3],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 2,
					},
					seedRows: seedAliceBob(),
					table: freshUsers(),
					verifyHash: true,
				});
			});
		});

		describe("true → false (disable, clobbers hashes)", () => {
			it("clobbers hashes when transitioning true → false", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: false,
				});
			});

			it("true → false with a new migration appended", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 2);
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1, m2],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: seedAliceBob(),
					table: freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("false → false (never enabled)", () => {
			it("keeps hashes empty when verification was never enabled", async () => {
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [
						buildMigrations((m) => m.addColumn("score", number(), 0)),
					],
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("no-op guard", () => {
			it("returns early when version matches AND setting hasn't changed (true → true)", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const initialColumns = freshUsers().c;
				const expectedHashes = rehashMigrationsFromScratch({
					columnRecord_: initialColumns,
					migrations_: [m1],
				});

				await runMigrationInUpgrade({
					assert: async ({ result, adapter }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
						const meta = await readTableMeta(adapter);
						// The early return skipped the put, so hashes are unchanged from seed
						expect(meta?.migrationHashes).toEqual(expectedHashes);
					},
					migrations: [m1],
					seedMeta: {
						hashes: expectedHashes,
						verify: true,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: seedAlice(),
					table: freshUsers(),
				});
			});

			it("returns early when version matches AND setting hasn't changed (false → false)", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));

				await runMigrationInUpgrade({
					assert: async ({ result }) => {
						expect(result.version).toBe(MIN_TABLE_VERSION + 1);
					},
					migrations: [m1],
					seedMeta: {
						hashes: [],
						verify: false,
						version: MIN_TABLE_VERSION + 1,
					},
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: false,
				});
			});
		});

		describe("multi-reopen cycles", () => {
			it("survives true → false → true across reopen cycle", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				let capturedMeta: SeedMeta | undefined;

				// Open 1: verifyHash: true → hashes populated
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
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
					seedRows: seedAlice(),
					table: freshUsers(),
				});

				// Open 2: verifyHash: false → hashes clobbered
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toEqual([]);
						expect(meta?.verifyMigration).toBe(false);
					},
					migrations: [m1],
					seedMeta: capturedMeta,
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: false,
				});

				// Open 3: verifyHash: true → rehash populated (new seed meta from open 2)
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						expect(
							(meta?.migrationHashes as ReadonlyArray<unknown>)?.length,
						).toBeGreaterThan(0);
						expect(meta?.verifyMigration).toBe(true);
					},
					migrations: [m1],
					seedRows: seedAlice(),
					table: freshUsers(),
					verifyHash: true,
				});
			});

			it("survives migrate → reopen with appended migration", async () => {
				const m1 = buildMigrations((m) => m.addColumn("score", number(), 0));
				const m2 = buildMigrations((m) => m.addColumn("level", number(), 100));
				let capturedMeta: SeedMeta | undefined;

				// Open 1: 1 migration runs, capture meta
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						capturedMeta = {
							hashes: meta?.migrationHashes as ReadonlyArray<MigrationHash>,
							verify: true,
							version: MIN_TABLE_VERSION + 1,
						};
					},
					migrations: [m1],
					seedRows: seedAlice(),
					table: freshUsers(),
				});

				// Open 2: seed with captured meta, 2 migrations (m1 + m2)
				// m1 already applied → only m2 runs, hashes accumulate to 2
				await runMigrationInUpgrade({
					assert: async ({ adapter }) => {
						const meta = await readTableMeta(adapter);
						expect(meta?.migrationHashes).toHaveLength(2);
						expect(meta?.version).toBe(MIN_TABLE_VERSION + 2);
					},
					migrations: [m1, m2],
					seedMeta: capturedMeta,
					seedRows: seedAlice(),
					table: freshUsers(),
				});
			});
		});
	});
});

describe("regression tests (index-executor refactor)", () => {
	it("addColumn → addIndex(unique) does not throw on duplicate backfill values", async () => {
		// Unique index is created after the row pass, so transient duplicate
		// backfill values don't trip it.
		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rows = await readAllRows(adapter, TABLE_NAME);
				expect(rows).toHaveLength(1);
				expect(rows[0]?.email).toBeNull();
				expect([...result.secondaryKeyMap.values()]).toHaveLength(2);
			},
			migrations: [
				buildMigrations((m) => {
					m.addColumn("email", string().nullable(), null);
					m.addIndex((cols, { unique }) => [
						unique().on(cols.email as ColumnLike),
					]);
				}),
			],
			seedRows: seedAlice(),
			table: freshUsers(),
		});
	});

	it("preserve-eligible alterColumn with transform drops and recreates the index", async () => {
		// A transform can produce transient duplicates on a unique index, so
		// even preserve-eligible indexes are dropped before and recreated after.
		const rows = seedAliceBob();
		await runMigrationInUpgrade({
			assert: async ({ result }) => {
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
			},
			migrations: [
				buildMigrations((m) =>
					m.alterColumn("name", string(), (old) => String(old).toUpperCase()),
				),
			],
			seedRows: rows,
			table: freshUsers(),
		});
	});

	it("renameColumn rebuilds index that is populated post-migration", async () => {
		// The rebuilt index is created after rows are renamed, so its entries
		// must reference the new name.
		await runMigrationInUpgrade({
			assert: async ({ adapter }) => {
				const hasIndex = await adapter.schema.hasIndex({
					name: "users_name_idx",
					table: TABLE_NAME,
				});
				expect(hasIndex).toBe(true);

				const idx = adapter.trx([TABLE_NAME], "readonly", async (trx) => {
					const t = trx.table(TABLE_NAME);
					const index = t.index("users_name_idx");
					const entries: StorageTableRow[] = [];
					for await (const { value } of index.scan()) {
						entries.push(value);
					}
					return entries;
				});
				const entries = await idx;
				const names = entries.map((r) => r.fullName).sort();
				expect(names).toEqual(["alice", "bob"]);
			},
			migrations: [buildMigrations((m) => m.renameColumn("name", "fullName"))],
			seedRows: seedAliceBob(),
			table: freshUsers(),
		});
	});

	it("addIndex-dropIndex of the same name is a no-op", async () => {
		const m1 = buildMigrations((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.age as ColumnLike)]),
		);
		const m2 = buildMigrations((m) => m.dropIndex("users_age_idx" as IdxName));

		await runMigrationInUpgrade({
			assert: async ({ result }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(1);
				expect(remaining[0]?.name).toBe("users_name_idx" as IdxName);
			},
			migrations: [m1, m2],
			seedRows: seedAliceBob(),
			table: freshUsers(),
		});
	});

	it("cascading dropColumn triggers index cleanup and row migration", async () => {
		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(1);
				expect(remaining[0]?.name).toBe("users_score_idx" as IdxName);
				expect(
					await adapter.schema.hasIndex({
						name: "users_score_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
				const rows = await readAllRows(adapter, TABLE_NAME);
				expect(rows[0]?.score).toBe(100);
				expect("name" in (rows[0] as StorageTableRow)).toBe(false);
			},
			migrations: [
				buildMigrations((m) => {
					m.dropColumn("name");
					m.addColumn("score", number(), 100);
					m.addIndex((cols, { index }) => [
						index().on(cols.score as ColumnLike),
					]);
				}),
			],
			seedRows: seedAlice(),
			table: freshUsers(),
		});
	});

	it("dropIndex(X) → addIndex(Y) works across migrations", async () => {
		const m1 = buildMigrations((m) =>
			m.dropIndex("users_name_age_idx" as IdxName),
		);
		const m2 = buildMigrations((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.age as ColumnLike)]),
		);

		await runMigrationInUpgrade({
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
						table: TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "users_age_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_age_idx",
						table: TABLE_NAME,
					}),
				).toBe(false);
			},
			migrations: [m1, m2],
			seedRows: seedAliceBob(),
			table: freshUsersWithCompositeIndex(),
		});
	});

	it("addIndex throws when the name already exists in the original schema", async () => {
		// The driver wraps all onUpgrade errors into AdapterError with the
		// original in .cause.
		let caught: unknown = null;
		try {
			await runMigrationInUpgrade({
				migrations: [
					buildMigrations((m) =>
						m.addIndex((cols, { index }) => [
							index().on(cols.name as ColumnLike),
						]),
					),
				],
				seedRows: seedAliceBob(),
				table: freshUsers(),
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
			await runMigrationInUpgrade({
				migrations: [
					buildMigrations((m) =>
						m.addIndex((cols, { index }) => [
							index().on(cols.age as ColumnLike),
							index().on(cols.age as ColumnLike),
						]),
					),
				],
				seedRows: seedAliceBob(),
				table: freshUsers(),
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
		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "nonexistent_idx" as IdxName,
						table: TABLE_NAME,
					}),
				).toBe(false);
			},
			migrations: [
				buildMigrations((m) => m.dropIndex("nonexistent_idx" as IdxName)),
			],
			seedRows: seedAliceBob(),
			table: freshUsers(),
		});
	});
});

describe("comprehensive runtime gaps", () => {
	it("alterColumn preserve rewires the index column-like to the new column instance", async () => {
		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rebuilt = [...result.secondaryKeyMap.values()];
				expect(rebuilt).toHaveLength(1);
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				const nameIdx = rebuilt[0]!;
				const newColumn = result.columns.name as Column | undefined;
				expect(nameIdx.columnLikes[0]).toBe(newColumn as never);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
			},
			migrations: [
				buildMigrations((m) =>
					m.alterColumn("name", string().nullable(), (old: unknown) =>
						old ? (old as string) : null,
					),
				),
			],
			seedRows: seedAliceBob(),
			table: freshUsers(),
		});
	});

	it("alterColumn on a column inside a composite index drops/recreates it", async () => {
		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(2);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
				expect(
					await adapter.schema.hasIndex({
						name: "users_name_age_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
			},
			migrations: [
				buildMigrations((m) =>
					m.alterColumn("name", string().nullable(), (old: unknown) =>
						old ? (old as string) : null,
					),
				),
			],
			seedRows: seedAliceBob(),
			table: freshUsersWithCompositeIndex(),
		});
	});

	it("renameColumn of the 2nd leg of a composite index rewires that leg only", async () => {
		await runMigrationInUpgrade({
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
			migrations: [buildMigrations((m) => m.renameColumn("age", "yearsOld"))],
			seedRows: seedAliceBob(),
			table: freshUsersWithCompositeIndex(),
		});
	});

	it("addIndex after a prior rename references the new column name", async () => {
		const m1 = buildMigrations((m) => m.renameColumn("name", "fullName"));
		const m2 = buildMigrations((m) =>
			m.addIndex((cols, { index }) => [
				index().on(cols.fullName as unknown as ColumnLike),
			]),
		);

		await runMigrationInUpgrade({
			assert: async ({ result }) => {
				const remaining = [...result.secondaryKeyMap.values()];
				expect(remaining).toHaveLength(2);
				const newIdx = remaining.find(
					(sk) => sk.name === ("users_fullName_idx" as IdxName),
				);
				expect(newIdx).toBeDefined();
				// biome-ignore lint/style/noNonNullAssertion: <asserted above>
				expect(getFullKeyPathFromColumnLike(newIdx!.columnLikes[0])).toBe(
					"fullName",
				);
			},
			migrations: [m1, m2],
			seedRows: seedAliceBob(),
			table: freshUsers(),
		});
	});

	it("bigint(indexable) column encodes through addColumn", async () => {
		const table = createTable(
			TABLE_NAME,
			{ balance: bigint({ indexable: true }), id: serial() },
			({ id, balance }, { pk, index }) => [pk().on(id), index().on(balance)],
		);

		await runMigrationInUpgrade({
			assert: async ({ result, adapter }) => {
				const rows = await readAllRows(adapter, TABLE_NAME);
				expect(rows[0]?.balance).not.toBe(10n);
				expect(
					await adapter.schema.hasIndex({
						name: "users_balance_idx",
						table: TABLE_NAME,
					}),
				).toBe(true);
				expect([...result.secondaryKeyMap.values()]).toHaveLength(1);
			},
			migrations: [
				buildMigrations((m) =>
					m.addColumn("balance", bigint({ indexable: true }), 10n),
				),
			],
			seedRows: seedAlice(),
			table,
		});
	});

	it("nullable secondary index keeps null rows in storage", async () => {
		const table = createTable(
			TABLE_NAME,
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

		await runMigrationInUpgrade({
			assert: async ({ adapter, result }) => {
				const rows = await readAllRows(adapter, TABLE_NAME);
				expect(rows).toHaveLength(2);
				const byId = new Map(rows.map((r) => [r.id, r]));
				expect(byId.get(2)?.nickname).toBeNull();
				expect(
					await adapter.schema.hasIndex({
						name: "users_nickname_idx",
						table: TABLE_NAME,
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
		await runMigrationInUpgrade({
			assert: async ({ adapter }) => {
				const rows = await readAllRows(adapter, TABLE_NAME);
				expect(rows).toHaveLength(1);
				expect("computed" in (rows[0] as StorageTableRow)).toBe(false);
			},
			migrations: [
				buildMigrations((m) =>
					m.addColumn(
						"computed",
						number().computed((b) => b.from().map(() => 1)),
					),
				),
			],
			seedRows: seedAlice(),
			table: freshUsers(),
		});
	});

	it("hand-built migration touching a PK column throws a migration error at runtime", async () => {
		const table = freshUsers();
		const m = new MigrationBuilder(
			createMockTableReference(TABLE_NAME),
			new Set<string>(), // no PK names → bypasses the builder-time guard
		);
		m.dropColumn("id");

		await expectToThrowDrizzlidbErrorAsync(() => {
			return runMigrationInUpgrade({
				migrations: [m["~build"]()],
				seedRows: seedAlice(),
				table,
			});
		}, DrizzlidbErrorCodeEnum.AdapterError);
	});
});
