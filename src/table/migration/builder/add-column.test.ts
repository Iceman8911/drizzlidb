import { describe, expect, expectTypeOf, it } from "bun:test";
import { array } from "@/column/array";
import { bigint } from "@/column/bigint";
import { boolean } from "@/column/boolean";
import { bytes } from "@/column/bytes";
import { date } from "@/column/date";
import { json } from "@/column/json";
import { number } from "@/column/number";
import { string } from "@/column/string";
import { createTable, serial } from "@/entrypoints";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import type { InferTableColumnRecordType } from "@/table/shared/column";
import { createMigrationAddColumnBuilder } from "./add-column";

// ── Table 1: simple string / number columns ────────────────────────────

const testTable = createTable(
	"test",
	{
		firstName: string(),
		id: serial(),
		lastName: string(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

type SourceColumns = typeof testTable.columns;
type SourceRow = InferTableColumnRecordType<SourceColumns, "select">;

const sampleRow: SourceRow = {
	firstName: "Dave",
	id: 1,
	lastName: "Bobpants",
};

// ── Table 2: complex column types ──────────────────────────────────────

type ProfileData = {
	website: string;
	theme: string;
};

const complexTable = createTable(
	"complex",
	{
		active: boolean(),
		balance: number(),
		bio: string().nullable(),
		data: json<ProfileData>(),
		id: serial(),
		joinedAt: date(),
		luckyNumber: bigint(),
		payload: bytes<ArrayBuffer>(),
		tags: array<string>(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

type ComplexSourceColumns = typeof complexTable.columns;
type ComplexSourceRow = InferTableColumnRecordType<
	ComplexSourceColumns,
	"select"
>;

const sampleComplexRow: ComplexSourceRow = {
	active: true,
	balance: 99.99,
	bio: "Hello world",
	data: { theme: "dark", website: "https://example.com" },
	id: 42,
	joinedAt: new Date("2025-01-15"),
	luckyNumber: 7n,
	payload: new ArrayBuffer(3),
	tags: ["admin", "beta"],
};

describe(createMigrationAddColumnBuilder, () => {
	describe("simple types", () => {
		it("preserves the column name passed to the factory", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				string().nullable(),
			).backfill(() => null);

			expect(result.name).toBe("fullName");
		});

		it("preserves the exact builder instance passed to the factory", () => {
			const builder = string().nullable();
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				builder,
			).backfill(() => null);

			expect(result.builder).toBe(builder);
		});

		it("passes the source row unchanged to the backfiller", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				string(),
			).backfill((row) => {
				expect(row).toStrictEqual(sampleRow);
				return `${row.firstName} ${row.lastName}`;
			});

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleRow)).toBe("Dave Bobpants");
		});

		it("supports column types other than string", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"age",
				number(),
			).backfill((row) => row.id);

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleRow)).toBe(sampleRow.id);
		});

		it("allows mappers that ignore the source columns entirely (callback)", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"greeting",
				string(),
			).backfill(() => "hello");

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleRow)).toBe("hello");
		});

		it("infers the source row type from the source columns record", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				string(),
			).backfill((row) => {
				expectTypeOf(row).toEqualTypeOf<SourceRow>();
				return row.firstName;
			});
		});

		it("allows returning null when the column is nullable", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				string().nullable(),
			).backfill(() => null);

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expectTypeOf(result.backfiller.cb(sampleRow)).toEqualTypeOf<
				string | null
			>();
		});

		it("rejects returning null when the column is non-nullable", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"age",
				number(),
			).backfill(
				// @ts-expect-error — non-nullable column cannot produce null
				() => null,
			);
		});
	});

	describe("static backfiller values", () => {
		it("stores a static value when a non-function is passed", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"greeting",
				string(),
			).backfill("hello");

			expect(result.backfiller).toStrictEqual({ type: "val", val: "hello" });
		});

		it("allows null when the column is nullable", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"fullName",
				string().nullable(),
			).backfill(null);

			expect(result.backfiller).toStrictEqual({ type: "val", val: null });
		});

		it("rejects null when the column is non-nullable", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"age",
				number(),
			).backfill(
				// @ts-expect-error — non-nullable column cannot accept null
				null,
			);
		});

		it("rejects a value of the wrong type", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"age",
				number(),
			).backfill(
				// @ts-expect-error — number column cannot accept string
				"not a number",
			);
		});

		it("blocks adding a column whose name already exists", () => {
			// @ts-expect-error — "firstName" is already in SourceColumns
			createMigrationAddColumnBuilder<SourceColumns>()(
				"firstName",
				string(),
			).backfill(() => "hello");
		});

		it("allows adding a column whose name does not exist yet", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"newColumn",
				string(),
			).backfill(() => "hello");
		});
	});

	describe("insertMode-driven arity", () => {
		it("requires an argument for required columns", () => {
			createMigrationAddColumnBuilder<SourceColumns>()(
				"name",
				string(),
			).backfill(() => "hello");
		});

		it("rejects calling without an argument for required columns", () => {
			const builder = createMigrationAddColumnBuilder<SourceColumns>()(
				"name",
				string(),
			);
			// @ts-expect-error — required column needs a backfiller argument
			builder.backfill();
		});

		it("allows omitting the argument for optional (default) columns", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"name",
				string().default("anon"),
			).backfill();

			if (result.backfiller.type !== "val") throw new Error("expected val");
			expect(result.backfiller.val).toBeUndefined();
		});

		it("still accepts an argument for optional (default) columns", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"name",
				string().default("anon"),
			).backfill("explicit");

			expect(result.backfiller).toStrictEqual({
				type: "val",
				val: "explicit",
			});
		});

		it("allows omitting the argument for absent (computed) columns", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"upperName",
				string().computed(($) =>
					$.from(testTable.columns.firstName).map((name) => name.toUpperCase()),
				),
			).backfill();

			if (result.backfiller.type !== "val") throw new Error("expected val");
			expect(result.backfiller.val).toBeUndefined();
		});

		it("rejects passing an argument to absent (computed) columns", () => {
			const builder = createMigrationAddColumnBuilder<SourceColumns>()(
				"upperName",
				string().computed(($) =>
					$.from(testTable.c.firstName).map((name) => name.toUpperCase()),
				),
			);
			// @ts-expect-error — computed columns don't accept backfill inputs
			builder.backfill(() => "hello");
		});

		it("allows omitting the argument for generated columns", () => {
			const result = createMigrationAddColumnBuilder<SourceColumns>()(
				"autoId",
				number().generated("insert"),
			).backfill();

			if (result.backfiller.type !== "val") throw new Error("expected val");
			expect(result.backfiller.val).toBeUndefined();
		});

		it("rejects passing an argument to generated columns", () => {
			const builder = createMigrationAddColumnBuilder<SourceColumns>()(
				"autoId",
				number().generated("insert"),
			);
			// @ts-expect-error — generated columns don't accept backfill inputs
			builder.backfill(() => 1);
		});
	});

	describe("serial column guard", () => {
		it("rejects passing a serial builder at the type level and throws at runtime", () => {
			const factory = createMigrationAddColumnBuilder<SourceColumns>();

			expectToThrowDrizzlidbError(
				() =>
					// @ts-expect-error — serial columns are unsupported in migrations
					factory("id2", serial()),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe("complex types", () => {
		it("derives a boolean column from source data", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"isVip",
				boolean(),
			).backfill((row) => row.active && row.balance > 50);

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toBe(true);
			expect(
				result.backfiller.cb({
					...sampleComplexRow,
					active: false,
					balance: 0,
				}),
			).toBe(false);
		});

		it("derives a bigint column from a computed source value", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"totalLuck",
				bigint(),
			).backfill((row) => row.luckyNumber * 100n);

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toBe(700n);
		});

		it("allows nullable bigint column to return null", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"maybeLuck",
				bigint().nullable(),
			).backfill((row) => (row.bio === null ? null : row.luckyNumber));

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toBe(7n);
			expect(
				result.backfiller.cb({ ...sampleComplexRow, bio: null }),
			).toBeNull();
		});

		it("derives a date column from source data", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"renewalDate",
				date(),
			).backfill(
				(row) => new Date(row.joinedAt.getTime() + 365 * 24 * 60 * 60 * 1000),
			);

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			const mapped = result.backfiller.cb(sampleComplexRow);
			expect(mapped).toBeInstanceOf(Date);
			expect(mapped.getFullYear()).toBe(2026);
		});

		it("derives a number column with computation from multiple source fields", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"balanceCents",
				number(),
			).backfill((row) => Math.round(row.balance * 100));

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toBe(9999);
			expect(
				result.backfiller.cb({ ...sampleComplexRow, balance: 1.006 }),
			).toBe(101);
		});

		it("derives a json column with a transformed object shape", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"summary",
				json<{ id: number; name: string }>(),
			).backfill((row) => ({
				id: row.id,
				name: row.bio ?? "anonymous",
			}));

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toEqual({
				id: 42,
				name: "Hello world",
			});
			expect(result.backfiller.cb({ ...sampleComplexRow, bio: null })).toEqual({
				id: 42,
				name: "anonymous",
			});
		});

		it("derives a string array column from a source column", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"upperTags",
				array<string>(),
			).backfill((row) => row.tags.map((t) => String(t).toUpperCase()));

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			expect(result.backfiller.cb(sampleComplexRow)).toEqual(["ADMIN", "BETA"]);
		});

		it("derives a bytes column from a source number field", () => {
			const result = createMigrationAddColumnBuilder<ComplexSourceColumns>()(
				"idBytes",
				bytes<ArrayBuffer>(),
			).backfill((row) => {
				const buf = new ArrayBuffer(4);
				new DataView(buf).setUint32(0, row.id);
				return buf;
			});

			expect(result.backfiller.type).toBe("cb");
			if (result.backfiller.type !== "cb") return;

			const mapped = result.backfiller.cb(sampleComplexRow);
			expect(mapped).toBeInstanceOf(ArrayBuffer);
			expect(new DataView(mapped).getUint32(0)).toBe(42);
		});
	});
});
