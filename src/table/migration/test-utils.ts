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
import type { ColumnBuilderComputedCallbackArgBuilder } from "@/column/shared/computed";
import { createMockTableReference } from "@/column/shared/test-util";
import { DrizzlidbError } from "@/error";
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
import { createTable, type Table } from "@/table/table";
import type { TableColumnRecord } from "../shared/types/column";
import { type Migration, MigrationBuilder } from "./builder";
import { executeMigrations } from "./executor";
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
	version: number;
	verify?: boolean;
	hashes?: ReadonlyArray<MigrationHash>;
	appliedAtMs?: number;
};

type RunOpts = {
	table: Table;
	migrations: ReadonlyArray<Migration>;
	verifyHash?: boolean;
	seedRows?: StorageTableRow[];
	seedMeta?: SeedMeta;
	preExistingSks?: ReadonlyArray<SecondaryKeyBuilderResult>;
	assert?: (args: {
		result: {
			columns: TableColumnRecord;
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
		case ColumnTypeEnum.Serial:
			return serial();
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
			throw DrizzlidbError.fromNever(type);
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

export type { RunOpts, SeedMeta };

export default {
	baseCols,
	buildColumn,
	buildMigrations,
	builtColumn,
	freshBuilder,
	freshUsers,
	freshUsersWithCompositeIndex,
	freshUsersWithIndexedBoolean,
	readAllRows,
	readTableMeta,
	runMigrationInUpgrade,
	seedAlice,
	seedAliceBob,
	TABLE_NAME,
};
