import { describe, expect, it } from "bun:test";
import { number, string } from "@/column";
import type { ColumnLike } from "@/column/shared/column-like";
import * as Result from "@/result";
import type { TableColumnRecord } from "@/table/shared/types/column";
import type { IdxName } from "../index-builder";
import { MigrationBuilder, type MigrationOperation } from "./builder";
import { compareMigrationOperationHash, hashMigrationOperation } from "./hash";

// A minimal column record fixture. Must contain at least one column for
// addIndex callbacks to reference.
const testColumns: TableColumnRecord = {
	id: number()["~build"]("test", "id"),
	name: string()["~build"]("test", "name"),
};

// Helper: build a single-op migration and return the operation.
const buildOp = (build: (m: MigrationBuilder) => void): MigrationOperation => {
	const m = new MigrationBuilder<typeof testColumns>("test");
	build(m);
	// biome-ignore lint/style/noNonNullAssertion: we always push exactly 1 op
	return m["~build"]()[0]!;
};

describe("hashMigrationOperation", () => {
	it("includes the operation type in the hash (no dropColumn/dropIndex collision)", () => {
		const dropColOp = buildOp((m) => m.dropColumn("name"));
		const dropIdxOp = buildOp((m) => m.dropIndex("users_name_idx" as IdxName));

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

	it("addIndex excludes the generated index name from the hash", () => {
		// Two callbacks that build structurally identical indexes but differ
		// only by the explicit name: they must produce the same hash.
		const op1 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.name as ColumnLike)]),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { index }) => [
				(index("custom_name") as ReturnType<typeof index>).on(
					cols.name as ColumnLike,
				),
			]),
		);

		const hash1 = hashMigrationOperation(op1, testColumns);
		const hash2 = hashMigrationOperation(op2, testColumns);

		expect(hash1).toBe(hash2);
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
				return [i.on(cols.name as ColumnLike)];
			}),
		);
		const op2 = buildOp((m) =>
			m.addIndex((cols, { index }) => [index().on(cols.name as ColumnLike)]),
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
		const base = "abc" as ReturnType<typeof hashMigrationOperation>;
		const different = "xbc" as ReturnType<typeof hashMigrationOperation>;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(0);
	});

	it("returns err(N) when the Nth character is the first difference", () => {
		const base = "abc" as ReturnType<typeof hashMigrationOperation>;
		const different = "axc" as ReturnType<typeof hashMigrationOperation>;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(1);
	});

	it("returns err(baseHash.length) when newHash is a strict superset of baseHash", () => {
		const base = "abc" as ReturnType<typeof hashMigrationOperation>;
		const different = "abcdef" as ReturnType<typeof hashMigrationOperation>;

		const result = compareMigrationOperationHash(base, different);

		expect(Result.isErr(result)).toBe(true);
		if (Result.isErr(result)) expect(result.error).toBe(3);
	});
});
