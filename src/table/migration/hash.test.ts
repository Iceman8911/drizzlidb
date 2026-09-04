import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import * as Result from "@/result";
import { createTable } from "../table";
import { MigrationBuilder, type MigrationOperation } from "./builder";
import {
	compareMigrationOperationHash,
	hashMigrationOperation,
	type MigrationOperationHash,
} from "./hash";

const mockTable = createTable(
	"test",
	{
		id: number(),
		name: string(),
		tags: array<string>(),
	},
	({ id, name }, { pk, idx }) => [pk().on(id), idx("name_idx").on(name)],
);

const testColumns = mockTable.columns;

type TestColumns = typeof testColumns;
type TestPrimaryKey = typeof mockTable.pk;
type TestSecondaryKeyRecord = typeof mockTable.$inferSecondaryKeyRecord;

const buildOp = (
	build: (
		m: MigrationBuilder<TestColumns, TestPrimaryKey, TestSecondaryKeyRecord>,
	) => void,
): MigrationOperation => {
	const m = new MigrationBuilder<
		TestColumns,
		TestPrimaryKey,
		TestSecondaryKeyRecord
	>(mockTable, new Set(["id"]));
	build(m);
	// biome-ignore lint/style/noNonNullAssertion: we always push exactly 1 op
	return m["~build"]()[0]!;
};

describe("hashMigrationOperation", () => {
	it("includes the operation type in the hash (no dropColumn/dropIndex collision)", () => {
		const dropColOp = buildOp((m) => m.dropColumn("name"));
		const dropIdxOp = buildOp((m) => m.dropIndex("name_idx"));

		const hash1 = hashMigrationOperation(dropColOp, testColumns);
		const hash2 = hashMigrationOperation(dropIdxOp, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("produces the same hash for identical operations", () => {
		const op1 = buildOp((m) => m.addColumn("age", number(), 0));
		const op2 = buildOp((m) => m.addColumn("age", number(), 0));

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).toBe(hash2);
	});

	it("produces different hashes when column config differs (nullable vs not)", () => {
		const op1 = buildOp((m) => m.addColumn("age", number(), 0));
		const op2 = buildOp((m) => m.addColumn("age", number().nullable(), 0));

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("produces different hashes for different column types (string vs number)", () => {
		const op1 = buildOp((m) => m.addColumn("score", number(), 0));
		const op2 = buildOp((m) => m.addColumn("score", string(), "0"));

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("addIndex includes manually set index names in the hash", () => {
		const op1 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index("custom_name").on(cols.name)]),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index("other_name").on(cols.name)]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("addIndex excludes auto-generated index names from the hash", () => {
		const op1 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.name)]),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index("custom_name").on(cols.name)]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		// TODO: add a helper for "re-hydrating" a migration metadata object from the hash to assert that the auto-generated name is not included in the hash.
		expect(hash1).not.toBe(hash2);
	});

	it("addIndex includes uniqueness in the hash for auto-named multiEntry indexes", () => {
		const op1 = buildOp((m) =>
			m.addIndex((cols, { multiEntry }) => [multiEntry().on(cols.tags)]),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { multiEntry }) => [
				multiEntry().on(cols.tags).unique(),
			]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("addIndex includes uniqueness in the hash for manually-named multiEntry indexes", () => {
		const op1 = buildOp((m) =>
			m.addIndex((cols, { multiEntry }) => [
				multiEntry("uniq_tags_idx").on(cols.tags),
			]),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { multiEntry }) => [
				multiEntry("uniq_tags_idx").on(cols.tags).unique(),
			]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});

	it("functions are hashed by arity only (intentional conservative limitation)", () => {
		const op1 = buildOp((m) => m.addColumn("flag", number(), () => 1));
		const op2 = buildOp((m) => m.addColumn("flag", number(), () => 2));

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		// Intentionally equal — function content is NOT part of the hash.
		// This is a documented limitation, NOT a bug.
		expect(hash1).toBe(hash2);
	});

	it("addIndex callback with same arity functions collide (conservative hashing)", () => {
		// Two addIndex callbacks that build the same indexes but with different
		// closure bodies. The hash should be the same since only the resulting
		// built index metadata is hashed.
		const op1 = buildOp((m) =>
			m.addIndex((cols, { index }) => {
				const i = index();
				return [i.on(cols.name)];
			}),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.name)]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).toBe(hash2);
	});

	it("renameColumn with different oldName/newName values produces different hashes", () => {
		const op1 = buildOp((m) => m.renameColumn("name", "fullName"));
		const op2 = buildOp((m) => m.renameColumn("name", "displayName"));

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).not.toBe(hash2);
	});
});

describe("compareMigrationOperationHash", () => {
	it("returns ok(true) when hashes are identical", () => {
		const hash = hashMigrationOperation(
			buildOp((m) => m.addColumn("score", number(), 0)),
			testColumns,
		);

		const result = compareMigrationOperationHash(hash, hash);

		expect(Result.isOk(result)).toBe(true);
		if (Result.isOk(result)) expect(result.value).toBe(true);
	});

	it("returns err(0) when the first character differs", () => {
		const base = "abc" as MigrationOperationHash;
		const different = "xbc" as MigrationOperationHash;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(0);
	});

	it("returns err(N) when the Nth character is the first difference", () => {
		const base = "abc" as MigrationOperationHash;
		const different = "axc" as MigrationOperationHash;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(1);
	});

	it("returns err(baseHash.length) when newHash is a strict superset of baseHash", () => {
		const base = "abc" as MigrationOperationHash;
		const different = "abcdef" as MigrationOperationHash;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(3);
	});
});
