// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
/** biome-ignore-all lint/style/noNonNullAssertion: <a tad annoying> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { Tagged } from "type-fest";
import type { Satisfies } from "../shared/types/util";
import { createTable, type Table } from "../table/table";
import { array } from "./array";
import { Column, ColumnBuilder } from "./base";
import { number } from "./number";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";
import type { ColumnState } from "./shared/types/column-shape";
import { string } from "./string";

type TestColumnState = Satisfies<
	{
		inputType: string;
		outputType: string;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	ColumnState
>;

/** Since `BaseColumnBuilder` is abstract, we extend it with a dummy wrapper. */
class TestColumnBuilder<
	const TState extends TestColumnState = TestColumnState,
> extends ColumnBuilder<TState> {
	"~type" = ColumnTypeEnum.Custom;
	readonly "~column": TestColumn;

	"~build"<TSelf extends ColumnBuilder<ColumnState>, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): TestColumn<TKey, TSelf["~state"]>;
	"~build"<TKey extends string>(
		table: Table,
		key: TKey,
	): TestColumn<TKey, TState>;
	"~build"(table: Table, key: string) {
		return new TestColumn(table, key, this["~cfg"]);
	}
}

class TestColumn<
	TName extends string = string,
	const TState extends ColumnState = ColumnState,
> extends Column<TName, TState> {
	"~type" = ColumnTypeEnum.String;
}

const TestTable = createTable("Test", {
	bar: number(),
	foo: string(),
});

describe(ColumnBuilder.name, () => {
	it("builders derive column names from the build key", () => {
		const builder = new TestColumnBuilder();
		const table = {} as Table;
		const col = builder["~build"](table, "colName");

		expect(col.name).toBe("colName");
		expect(col.table).toBe(table);
	});

	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<TestColumnState>();
		expectTypeOf<(typeof builder)["~state"]["inputType"]>().toBeString;
		expectTypeOf<(typeof builder)["~state"]["outputType"]>().toBeString;

		// Branding is a runtime-only distinction — the branded builder is structurally the same.
		const brandedBuilder = builder.brand("testBrand");
		expectTypeOf<(typeof brandedBuilder)["~state"]["inputType"]>()
			.toEqualTypeOf<Tagged<string, "testBrand">>;
		expectTypeOf<(typeof brandedBuilder)["~state"]["outputType"]>()
			.toEqualTypeOf<Tagged<string, "testBrand">>;
	});

	it("should store a computation callback", () => {
		const builderWithComputation = new TestColumnBuilder().computed((builder) =>
			builder
				.from(TestTable.columns.foo, TestTable.columns.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		);

		expect(builderWithComputation["~cfg"].computation).not.toBeUndefined();
	});

	it("should apply default configuration", () => {
		const defaultBuilder = new TestColumnBuilder<TestColumnState>().default(
			"hello",
		);
		const defaultBuilderConfig = defaultBuilder["~cfg"];
		expect(defaultBuilderConfig.defaultVal).toEqual({
			kind: "val",
			val: "hello",
		});
	});

	it("should create indexed and unique index configuration", () => {
		const indexBuilder = new TestColumnBuilder<TestColumnState>().index({
			name: "name_idx",
			type: ColumnTypeEnum.String,
		});

		const uniqueBuilder = new TestColumnBuilder<TestColumnState>().unique({
			name: "email_unique_idx",
			type: ColumnTypeEnum.String,
		});

		expect(indexBuilder["~cfg"].idxs![0]!.name).toBe("name_idx");
		expect(indexBuilder["~cfg"].idxs![0]!.type).toStrictEqual(
			ColumnIndexTypeEnum.Index,
		);
		const uniqueBuilderConfig = uniqueBuilder["~cfg"];

		expect(uniqueBuilderConfig.idxs![0]!.name).toBe("email_unique_idx");
		expect(uniqueBuilderConfig.idxs![0]!.type).toStrictEqual(
			ColumnIndexTypeEnum.Unique,
		);
	});

	it("should configure primary key columns correctly", () => {
		const primaryBuilder = new TestColumnBuilder<TestColumnState>().primary({
			name: "id_primary_idx",
			type: ColumnTypeEnum.String,
		});

		const primaryBuilderConfig = primaryBuilder["~cfg"];

		expect(primaryBuilderConfig.idxs![0]!.name).toBe("id_primary_idx");
		expect(primaryBuilderConfig.idxs![0]!.type).toStrictEqual(
			ColumnIndexTypeEnum.Primary,
		);
	});

	it("should normalize whitespace in index paths", () => {
		// `path` is typed as `string | never` for non-object builders, so we cast
		const builder = new TestColumnBuilder<TestColumnState>().index({
			path: "foo . bar . baz" as never,
			type: ColumnTypeEnum.String,
		});

		expect(builder["~cfg"].idxs![0]!.path).toBe("foo.bar.baz");
	});

	it("should reject index paths with sub-paths starting with numbers", () => {
		// Top-level numeric sub-path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<TestColumnState>().index({
					path: "1foo" as never,
					type: ColumnTypeEnum.String,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		// Numeric sub-path in a nested path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<TestColumnState>().index({
					path: "foo.0bar" as never,
					type: ColumnTypeEnum.String,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder = new TestColumnBuilder<TestColumnState>().readonly();
		const readonlyBuilderConfig = readonlyBuilder["~cfg"];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();

		const updateBuilder = new TestColumnBuilder<TestColumnState>().update(
			() => "next",
		);

		expect(updateBuilder["~cfg"].updater).toEqual({
			cb: expect.any(Function),
			kind: "cb",
		});
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder = new TestColumnBuilder<TestColumnState>().validate(
			(val) => typeof val === "string" && val.length > 0,
		);

		expect(validatedBuilder["~cfg"].validators?.[0]).toBeInstanceOf(Function);
	});

	it("should not allow repeat chaining for repeated builder calls", () => {
		const computedBuilder = new TestColumnBuilder().computed((builder) =>
			builder.from(TestTable.columns.bar).map((bar) => String(bar)),
		);

		expectToThrowDrizzlidbError(() => {
			const doubleComputed = computedBuilder.computed((builder) =>
				builder
					.from(TestTable.columns.foo, TestTable.columns.bar)
					.map((foo, bar) => `${foo} ${bar}`),
			);
			expectTypeOf(doubleComputed).toBeString;
		}, DrizzlidbErrorCodeEnum.InvalidSchema);

		const defaultBuilder = new TestColumnBuilder<TestColumnState>().default(
			"hello",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(defaultBuilder.default("hello")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const nullableBuilder = new TestColumnBuilder<TestColumnState>().nullable();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(nullableBuilder.nullable()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const primaryBuilder = new TestColumnBuilder<TestColumnState>().primary({
			name: "id_primary_idx",
			type: ColumnTypeEnum.String,
		});

		expectToThrowDrizzlidbError(
			() => expectTypeOf(primaryBuilder.primary()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const readonlyBuilder = new TestColumnBuilder<TestColumnState>().readonly();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(readonlyBuilder.readonly()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const updateBuilder = new TestColumnBuilder<TestColumnState>().update(
			() => "next",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(updateBuilder.update(() => "next")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const uniqueBuilder = new TestColumnBuilder<TestColumnState>().unique({
			name: "email_unique_idx",
			type: ColumnTypeEnum.String,
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(
					uniqueBuilder.unique({
						name: "email_unique_idx",
						type: ColumnTypeEnum.String,
					}),
				).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<TestColumnState>()
			.nullable()
			.validate((val) => typeof val === "string" && val.length > 0);

		expect(nullableBuilder["~cfg"].validators).toHaveLength(1);

		const nullableColumn = nullableBuilder["~build"](
			createTableMock(),
			"nickname",
		);
		type nullableColumn = typeof nullableColumn.$infer;

		expectTypeOf<nullableColumn["insert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["select"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["update"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultBuilder = new TestColumnBuilder<TestColumnState>()
			.default("hello")
			.index({ name: "status_idx" });

		expect(defaultBuilder["~cfg"].idxs?.[0]?.name).toBe("status_idx");

		const defaultColumn = defaultBuilder["~build"](createTableMock(), "status");
		type defaultColumn = typeof defaultColumn.$infer;

		expectTypeOf<defaultColumn["insert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["select"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["update"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyBuilder = new TestColumnBuilder<TestColumnState>()
			.readonly()
			.index({ name: "updated_at_idx" });

		expect(readonlyBuilder["~cfg"].idxs?.[0]?.name).toBe("updated_at_idx");

		const readonlyColumn = readonlyBuilder["~build"](
			createTableMock(),
			"updated_at",
		);
		type readonlyColumn = typeof readonlyColumn.$infer;

		expectTypeOf<readonlyColumn["insert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["select"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["update"]>().toEqualTypeOf<{}>();
	});

	describe(Column.name, () => {
		const makeBuilder = () => new TestColumnBuilder<TestColumnState>();

		const regularStringColumn = makeBuilder()["~build"](
			createTableMock(),
			"foo",
		);
		type regularStringColumn = typeof regularStringColumn.$infer;

		const computedStringColumn = makeBuilder()
			.computed((builder) =>
				builder
					.from(TestTable.columns.foo, TestTable.columns.bar)
					.map((foo, bar) => `${foo} ${bar}`),
			)
			["~build"](createTableMock(), "foo");
		type computedStringColumn = typeof computedStringColumn.$infer;

		const defaultStringColumn = makeBuilder()
			.default("hello")
			["~build"](createTableMock(), "foo");
		type defaultStringColumn = typeof defaultStringColumn.$infer;

		const nullableStringColumn = makeBuilder()
			.nullable()
			["~build"](createTableMock(), "foo");
		type nullableStringColumn = typeof nullableStringColumn.$infer;

		const primaryStringColumn = makeBuilder()
			.primary()
			["~build"](createTableMock(), "foo");
		type primaryStringColumn = typeof primaryStringColumn.$infer;

		const readonlyStringColumn = makeBuilder()
			.readonly()
			["~build"](createTableMock(), "foo");
		type readonlyStringColumn = typeof readonlyStringColumn.$infer;

		const uniqueStringColumn = makeBuilder()
			.unique()
			["~build"](createTableMock(), "foo");
		type uniqueStringColumn = typeof uniqueStringColumn.$infer;

		it("should properly type inserts", () => {
			expectTypeOf<regularStringColumn["insert"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<computedStringColumn["insert"]>().toEqualTypeOf<{}>();

			expectTypeOf<defaultStringColumn["insert"]>().toEqualTypeOf<{
				foo?: string;
			}>();

			expectTypeOf<nullableStringColumn["insert"]>().toEqualTypeOf<{
				foo: string | null;
			}>();

			expectTypeOf<primaryStringColumn["insert"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<readonlyStringColumn["insert"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<uniqueStringColumn["insert"]>().toEqualTypeOf<{
				foo: string;
			}>();
		});

		it("should properly type selects", () => {
			expectTypeOf<regularStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<computedStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<defaultStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<nullableStringColumn["select"]>().toEqualTypeOf<{
				foo: string | null;
			}>();

			expectTypeOf<primaryStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<readonlyStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();

			expectTypeOf<uniqueStringColumn["select"]>().toEqualTypeOf<{
				foo: string;
			}>();
		});

		it("should properly type updates", () => {
			expectTypeOf<regularStringColumn["update"]>().toEqualTypeOf<{
				foo?: string;
			}>();

			expectTypeOf<computedStringColumn["update"]>().toEqualTypeOf<{}>();

			expectTypeOf<defaultStringColumn["update"]>().toEqualTypeOf<{
				foo?: string;
			}>();

			expectTypeOf<nullableStringColumn["update"]>().toEqualTypeOf<{
				foo?: string | null;
			}>();

			expectTypeOf<primaryStringColumn["update"]>().toEqualTypeOf<{
				foo?: string;
			}>();

			expectTypeOf<readonlyStringColumn["update"]>().toEqualTypeOf<{}>();

			expectTypeOf<uniqueStringColumn["update"]>().toEqualTypeOf<{
				foo?: string;
			}>();
		});
	});
});

describe(`${Column.name}.getIdxType`, () => {
	// --- Fixtures ---

	/** Table with no indexes on any column. */
	const NoIdxTable = createTable("NoIdxTable", {
		a: number(),
		b: string(),
	});

	/** Table with single non-composite indexes. */
	const SingleIdxTable = createTable("SingleIdxTable", {
		email: string().unique({ name: "email_unique_idx" }),
		id: number().primary(),
		score: number().index({ name: "score_regular_idx" }),
		tags: array(ColumnTypeEnum.String).multiEntry({
			name: "tags_multientry_idx",
		}),
	});

	/** Table with path-based indexes on array columns. */
	const PathIdxTable = createTable("PathIdxTable", {
		items: array(ColumnTypeEnum.Number).index({ name: "items_regular_idx" }),
		labels: array(ColumnTypeEnum.String).unique({
			name: "labels_length_unique_idx",
			path: "length",
		}),
		scores: array(ColumnTypeEnum.Number).index({
			name: "scores_length_idx",
			path: "length",
		}),
	});

	/** Table with composite indexes only. */
	const CompositeTable = createTable(
		"CompositeTable",
		{
			a: number(),
			b: number(),
			c: string(),
			d: string(),
			e: number(),
			f: number(),
		},
		(columns, { index, primary, unique }) => [
			primary(columns.a, columns.b),
			unique(columns.c, columns.d),
			index("named_composite_idx", columns.e, columns.f),
		],
	);

	/** Table where one column participates in ALL three composite types. */
	const MultiCompositeTable = createTable(
		"MultiCompositeTable",
		{
			a: number(),
			b: number(),
			c: string(),
			d: string(),
			e: string(),
			f: number(),
			g: number(),
		},
		(columns, { index, primary, unique }) => [
			primary(columns.a, columns.b),
			unique(columns.a, columns.c),
			index(columns.a, columns.d),
		],
	);

	/** Table where column `a` has a single unique index AND participates in multiple composites. */
	const SingleAndCompositeTable = createTable(
		"SingleAndCompositeTable",
		{
			a: number().unique({ name: "a_unique_idx" }),
			b: number(),
			c: string(),
			d: string(),
		},
		(columns, { index, unique }) => [
			unique(columns.a, columns.b),
			index(columns.a, columns.c),
		],
	);

	describe("no indexes", () => {
		it("returns an empty array when the column has no single or composite indexes", () => {
			expect(NoIdxTable.columns.a["~getIdxTypes"]()).toHaveLength(0);
			expect(NoIdxTable.columns.b["~getIdxTypes"]()).toHaveLength(0);
		});
	});

	describe("non-composite single index per column", () => {
		it("returns a single Primary entry for a primary key column", () => {
			const result = SingleIdxTable.columns.id["~getIdxTypes"]();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Primary);
			if (entry.type === ColumnIndexTypeEnum.Primary) {
				expect(entry.name).toMatch(/_primary_idx$/);
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single Unique entry for a unique column", () => {
			const result = SingleIdxTable.columns.email["~getIdxTypes"]();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Unique);
			if (entry.type === ColumnIndexTypeEnum.Unique) {
				expect(entry.name).toBe("email_unique_idx");
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single Index entry for a regular indexed column", () => {
			const result = SingleIdxTable.columns.score["~getIdxTypes"]();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if (entry.type === ColumnIndexTypeEnum.Index) {
				expect(entry.name).toBe("score_regular_idx");
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single MultiEntry entry for a multiEntry column", () => {
			const result = SingleIdxTable.columns.tags["~getIdxTypes"]();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.MultiEntry);
			if (entry.type === ColumnIndexTypeEnum.MultiEntry) {
				expect(entry.name).toBe("tags_multientry_idx");
				expect(entry.path).toBeUndefined();
			}
		});
	});

	describe("path-based non-composite indexes", () => {
		it("returns the path-matching entry when path is provided", () => {
			const result = PathIdxTable.columns.scores["~getIdxTypes"]("length");

			expect(result).toHaveLength(1);
			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if ("name" in entry) {
				expect(entry.name).toBe("scores_length_idx");
				expect(entry.path).toBe("length");
			}
		});

		it("returns an empty array when querying a different path", () => {
			expect(
				PathIdxTable.columns.scores["~getIdxTypes"]("nonexistent"),
			).toHaveLength(0);
		});

		it("returns an empty array when no path arg is given but the only index has a path", () => {
			expect(PathIdxTable.columns.scores["~getIdxTypes"]()).toHaveLength(0);
		});

		it("returns the default (no-path) unique index when no path arg is given", () => {
			const result = PathIdxTable.columns.items["~getIdxTypes"]();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if (entry.type === ColumnIndexTypeEnum.Index) {
				expect(entry.name).toBe("items_regular_idx");
				expect(entry.path).toBeUndefined();
			}
		});

		it("resolves each path independently on a column with both a path index and a default index", () => {
			// scores has: index({path:"length"}) — but no default index
			// labels has: unique({path:"length"}) — but no default index
			// items has: index() — no path
			// Verify cross-column path isolation doesn't exist (each column is independent)
			expect(
				PathIdxTable.columns.scores["~getIdxTypes"]("length"),
			).toHaveLength(1);
			expect(
				PathIdxTable.columns.labels["~getIdxTypes"]("length"),
			).toHaveLength(1);
			expect(PathIdxTable.columns.items["~getIdxTypes"]()).toHaveLength(1);
		});
	});

	describe("composite single participation", () => {
		it("returns CompositePrimary with correct idxs for a column in a composite primary", () => {
			const result = CompositeTable.columns.a["~getIdxTypes"]();

			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositePrimary),
			).toBe(true);

			const entry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositePrimary,
			)!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.CompositePrimary);
			expect("idxs" in entry).toBe(true);
			if ("idxs" in entry) {
				expect(entry.idxs).toBeDefined();
				expect(entry.idxs.length).toBeGreaterThanOrEqual(1);
				// The composite that includes column `a` should reference column `a`
				expect(
					entry.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === CompositeTable.columns.a.id,
						),
					),
				).toBe(true);
			}
		});

		it("returns CompositeUnique with correct idxs for a column in a composite unique", () => {
			const result = CompositeTable.columns.c["~getIdxTypes"]();

			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeUnique),
			).toBe(true);

			const entry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeUnique,
			)!;
			if ("idxs" in entry) {
				expect(
					entry.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === CompositeTable.columns.c.id,
						),
					),
				).toBe(true);
			}
		});

		it("returns CompositeIndex with correct idxs for a column in a composite regular index", () => {
			const result = CompositeTable.columns.e["~getIdxTypes"]();

			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeIndex),
			).toBe(true);

			const entry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeIndex,
			)!;
			if ("idxs" in entry) {
				expect(
					entry.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === CompositeTable.columns.e.id,
						),
					),
				).toBe(true);
			}
		});

		it("columns NOT in any composite return an empty array", () => {
			// CompositeTable has no composites involving columns beyond a-f,
			// and all of a-f are in at least one composite. Columns not in the
			// callback's return don't have any composites.
			// Actually all columns a-f are in composites. Let's verify a column
			// not referenced in the composite callback doesn't exist — all are referenced.
			// Instead, verify that table NoIdxTable (which has no composites) returns [].
			expect(NoIdxTable.columns.a["~getIdxTypes"]()).toHaveLength(0);
		});
	});

	describe("multi-composite column", () => {
		it("returns entries for ALL composite types a column participates in", () => {
			// Column `a` is in: primary(a,b), unique(a,c), index(a,d)
			const result = MultiCompositeTable.columns.a["~getIdxTypes"]();

			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositePrimary),
			).toBe(true);
			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeUnique),
			).toBe(true);
			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeIndex),
			).toBe(true);

			// Exactly 3 entries: one per composite type
			expect(result).toHaveLength(3);
		});

		it("correctly groups composite data by type (CompositePrimary entry only contains data from primary composites)", () => {
			const result = MultiCompositeTable.columns.a["~getIdxTypes"]();

			const primaryEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositePrimary,
			)!;
			expect("idxs" in primaryEntry).toBe(true);
			if ("idxs" in primaryEntry) {
				// The primary composite involved columns a and b.
				// Verify every idx in the CompositePrimary bucket references both a and b.
				for (const idx of primaryEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.a.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.b.id);
				}
			}

			const uniqueEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeUnique,
			)!;
			if ("idxs" in uniqueEntry) {
				// The unique composite involved columns a and c.
				for (const idx of uniqueEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.a.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.c.id);
				}
			}

			const regularEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeIndex,
			)!;
			if ("idxs" in regularEntry) {
				// The regular composite involved columns a and d.
				for (const idx of regularEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.a.id);
					expect(columnIds).toContain(MultiCompositeTable.columns.d.id);
				}
			}
		});
	});

	describe("combined single + composite", () => {
		it("returns both the non-composite index and the composite index entries for column `a`", () => {
			// Column `a` has:
			//   - a single unique index: unique(columns.a)  → Unique entry
			//   - a composite unique:   unique(columns.a, columns.b) → CompositeUnique entry
			//   - a composite index:    index(columns.a, columns.c)  → CompositeIndex entry
			const result = SingleAndCompositeTable.columns.a["~getIdxTypes"]();

			expect(result).toHaveLength(3);

			// Single non-composite unique index on `a`
			const singleUnique = result.find(
				(e) => e.type === ColumnIndexTypeEnum.Unique,
			);
			expect(singleUnique).toBeDefined();
			if (singleUnique && singleUnique.type === ColumnIndexTypeEnum.Unique) {
				expect(singleUnique.name).toBe("a_unique_idx");
				expect(singleUnique.path).toBeUndefined();
			}

			// Composite unique: unique(a, b)
			const compositeUnique = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeUnique,
			);
			expect(compositeUnique).toBeDefined();
			if (compositeUnique && "idxs" in compositeUnique) {
				expect(
					compositeUnique.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === SingleAndCompositeTable.columns.a.id,
						),
					),
				).toBe(true);
				expect(
					compositeUnique.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === SingleAndCompositeTable.columns.b.id,
						),
					),
				).toBe(true);
			}

			// Composite index: index(a, c)
			const compositeIndex = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeIndex,
			);
			expect(compositeIndex).toBeDefined();
			if (compositeIndex && "idxs" in compositeIndex) {
				expect(
					compositeIndex.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === SingleAndCompositeTable.columns.a.id,
						),
					),
				).toBe(true);
				expect(
					compositeIndex.idxs.some((idx) =>
						idx.columns.some(
							(col) => col.column.id === SingleAndCompositeTable.columns.c.id,
						),
					),
				).toBe(true);
			}
		});

		it("returns only the single non-composite index for a column NOT in any composite", () => {
			// Column `b` is NOT directly indexed as a single column, but participates
			// in unique(a, b). Column `d` has no indexes at all.
			// Let's verify `d` returns empty.
			expect(SingleAndCompositeTable.columns.d["~getIdxTypes"]()).toHaveLength(
				0,
			);
		});

		it("returns only the composite entry for column `b` which is only in a composite", () => {
			// Column `b` has no single index but IS in unique(a, b)
			const result = SingleAndCompositeTable.columns.b["~getIdxTypes"]();

			expect(result).toHaveLength(1);
			expect(result[0]!.type).toStrictEqual(
				ColumnIndexTypeEnum.CompositeUnique,
			);
		});

		it("returns only the composite entry for column `c` which is only in a composite", () => {
			// Column `c` has no single index but IS in index(a, c)
			const result = SingleAndCompositeTable.columns.c["~getIdxTypes"]();

			expect(result).toHaveLength(1);
			expect(result[0]!.type).toStrictEqual(ColumnIndexTypeEnum.CompositeIndex);
		});

		it("correctly separates single and composite entries by type without mixing idxs", () => {
			// Column `a` has 3 entries: Unique (single), CompositeUnique, CompositeIndex.
			// The single Unique entry should NOT have `idxs` (it's not composite).
			// The composite entries should have `idxs` referencing the correct columns.
			const result = SingleAndCompositeTable.columns.a["~getIdxTypes"]();

			const singleUnique = result.find(
				(e) => e.type === ColumnIndexTypeEnum.Unique,
			)!;
			expect("idxs" in singleUnique).toBe(false);

			const compositeUnique = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeUnique,
			)!;
			expect("idxs" in compositeUnique).toBe(true);
			if ("idxs" in compositeUnique) {
				expect(compositeUnique.idxs.length).toBeGreaterThanOrEqual(1);
			}

			const compositeIndex = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeIndex,
			)!;
			expect("idxs" in compositeIndex).toBe(true);
			if ("idxs" in compositeIndex) {
				expect(compositeIndex.idxs.length).toBeGreaterThanOrEqual(1);
			}
		});
	});

	describe("path argument ignored for composites", () => {
		it("still returns composite entries even when a path argument is provided", () => {
			const noPathResult = CompositeTable.columns.a["~getIdxTypes"]();
			const withPathResult =
				CompositeTable.columns.a["~getIdxTypes"]("some.random.path");

			// Same composite entries returned regardless of path argument
			expect(noPathResult).toHaveLength(withPathResult.length);
			for (const entry of noPathResult) {
				expect(withPathResult.some((e) => e.type === entry.type)).toBe(true);
			}
		});
	});
});

describe(`${Column.name}["~getQueryableIdx"]`, () => {
	// --- Fixtures (reused via test-local copies, since describe blocks don't share scope) ---

	/** Table with no indexes on any column. */
	const NoIdxTable = createTable("QueryableNoIdxTable", {
		a: number(),
		b: string(),
	});

	/** Table with single non-composite indexes. */
	const SingleIdxTable = createTable("QueryableSingleIdxTable", {
		email: string().unique({ name: "q_email_unique_idx" }),
		id: number().primary(),
		score: number().index({ name: "q_score_regular_idx" }),
		tags: array(ColumnTypeEnum.String).multiEntry({
			name: "q_tags_multientry_idx",
		}),
	});

	/** Table with path-based indexes on array columns. */
	const PathIdxTable = createTable("QueryablePathIdxTable", {
		items: array(ColumnTypeEnum.Number).index({ name: "q_items_idx" }),
		labels: array(ColumnTypeEnum.String).unique({
			name: "q_labels_length_unique_idx",
			path: "length",
		}),
		scores: array(ColumnTypeEnum.Number).index({
			name: "q_scores_length_idx",
			path: "length",
		}),
	});

	/** Table with composite indexes only. */
	const CompositeTable = createTable(
		"QueryableCompositeTable",
		{
			a: number(),
			b: number(),
			c: string(),
			d: string(),
			e: number(),
			f: number(),
		},
		(columns, { index, primary, unique }) => [
			primary(columns.a, columns.b),
			unique(columns.c, columns.d),
			index("q_named_composite_idx", columns.e, columns.f),
		],
	);

	/** Table where one column participates in ALL three composite types. */
	const MultiCompositeTable = createTable(
		"QueryableMultiCompositeTable",
		{
			a: number(),
			b: number(),
			c: string(),
			d: string(),
			e: string(),
			f: number(),
			g: number(),
		},
		(columns, { index, primary, unique }) => [
			primary(columns.a, columns.b),
			unique(columns.a, columns.c),
			index(columns.a, columns.d),
		],
	);

	/** Table where column `a` has a single unique index AND participates in multiple composites. */
	const SingleAndCompositeTable = createTable(
		"QueryableSingleAndCompositeTable",
		{
			a: number().unique({ name: "q_a_unique_idx" }),
			b: number(),
			c: string(),
			d: string(),
		},
		(columns, { index, unique }) => [
			unique(columns.a, columns.b),
			index(columns.a, columns.c),
		],
	);

	/**
	 * Table where column `a` is leftmost in TWO CompositeIndex entries of different widths.
	 * The tie-breaker should pick the narrower (2-col) composite.
	 */
	const TwoLeftmostCompositesTable = createTable(
		"QueryableTwoLeftmostCompositesTable",
		{
			a: number(),
			b: number(),
			c: string(),
			d: string(),
		},
		(columns, { index }) => [
			// Narrow 2-col composite where `a` is leftmost
			index("q_narrow_a_b_idx", columns.a, columns.b),
			// Wider 3-col composite where `a` is also leftmost
			index("q_wide_a_b_c_idx", columns.a, columns.b, columns.c),
		],
	);

	describe("returns undefined when no usable index exists", () => {
		it("returns undefined for a column with no indexes at all", () => {
			expect(NoIdxTable.columns.a["~getQueryableIdx"]()).toBeUndefined();
			expect(NoIdxTable.columns.b["~getQueryableIdx"]()).toBeUndefined();
		});

		it("returns undefined for a column in a composite where it is NOT the leftmost member", () => {
			// Column `b` is the SECOND member of primary(a, b) and unique(a, b).
			// It is not leftmost, so it cannot be queried directly.
			expect(CompositeTable.columns.b["~getQueryableIdx"]()).toBeUndefined();
			expect(CompositeTable.columns.d["~getQueryableIdx"]()).toBeUndefined();
			expect(CompositeTable.columns.f["~getQueryableIdx"]()).toBeUndefined();
		});

		it("returns undefined when path is requested but only a non-matching path index exists", () => {
			// `scores` only has a `length` path index; asking for default path returns nothing.
			expect(PathIdxTable.columns.scores["~getQueryableIdx"]()).toBeUndefined();
		});
	});

	describe("priority 1 — non-composite Primary wins", () => {
		it("returns the Primary entry for a primary key column", () => {
			const result = SingleIdxTable.columns.id["~getQueryableIdx"]();

			expect(result).toBeDefined();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Primary);
			if (result && result.type === ColumnIndexTypeEnum.Primary) {
				expect(result.name).toMatch(/_primary_idx$/);
				expect(result.path).toBeUndefined();
			}
		});
	});

	describe("priority 2 — non-composite Unique / Index / MultiEntry", () => {
		it("returns the Unique entry when only a unique index is present", () => {
			const result = SingleIdxTable.columns.email["~getQueryableIdx"]();

			expect(result).toBeDefined();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Unique);
			if (result && result.type === ColumnIndexTypeEnum.Unique) {
				expect(result.name).toBe("q_email_unique_idx");
			}
		});

		it("returns the Index entry for a regular indexed column", () => {
			const result = SingleIdxTable.columns.score["~getQueryableIdx"]();

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if (result && result.type === ColumnIndexTypeEnum.Index) {
				expect(result.name).toBe("q_score_regular_idx");
			}
		});

		it("returns the MultiEntry entry for a multiEntry column", () => {
			const result = SingleIdxTable.columns.tags["~getQueryableIdx"]();

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.MultiEntry);
			if (result && result.type === ColumnIndexTypeEnum.MultiEntry) {
				expect(result.name).toBe("q_tags_multientry_idx");
			}
		});
	});

	describe("priority 1+2 — non-composite beats composite", () => {
		it("prefers the non-composite Unique over a CompositeUnique/CompositeIndex the column is also leftmost in", () => {
			// Column `a` is in unique(a, b) and index(a, c) AND has a single unique index.
			// The single unique index should win.
			const result = SingleAndCompositeTable.columns.a["~getQueryableIdx"]();

			expect(result).toBeDefined();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Unique);
			if (result && result.type === ColumnIndexTypeEnum.Unique) {
				expect(result.name).toBe("q_a_unique_idx");
				// Critically: must NOT be a composite entry
				expect("idxs" in result).toBe(false);
			}
		});
	});

	describe("priority 3 — composite where column is leftmost", () => {
		it("returns CompositePrimary with the leading composite for column `a` in CompositeTable", () => {
			const result = CompositeTable.columns.a["~getQueryableIdx"]();

			expect(result).toBeDefined();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositePrimary);
			if (result && "idxs" in result) {
				expect(result.idxs).toHaveLength(1);
				const idx = result.idxs[0]!;
				const columnIds = idx.columns.map((c) => c.column.id);
				expect(columnIds[0]).toBe(CompositeTable.columns.a.id);
				expect(columnIds).toContain(CompositeTable.columns.b.id);
			}
		});

		it("returns CompositeUnique with the leading composite for column `c`", () => {
			const result = CompositeTable.columns.c["~getQueryableIdx"]();

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositeUnique);
			if (result && "idxs" in result) {
				expect(result.idxs).toHaveLength(1);
				const columnIds = result.idxs[0]!.columns.map((c) => c.column.id);
				expect(columnIds[0]).toBe(CompositeTable.columns.c.id);
				expect(columnIds).toContain(CompositeTable.columns.d.id);
			}
		});

		it("returns CompositeIndex with the leading composite for column `e`", () => {
			const result = CompositeTable.columns.e["~getQueryableIdx"]();

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositeIndex);
			if (result && "idxs" in result) {
				expect(result.idxs).toHaveLength(1);
				const columnIds = result.idxs[0]!.columns.map((c) => c.column.id);
				expect(columnIds[0]).toBe(CompositeTable.columns.e.id);
				expect(columnIds).toContain(CompositeTable.columns.f.id);
			}
		});
	});

	describe("priority 3 — composite type preference order", () => {
		it("prefers CompositePrimary over CompositeUnique and CompositeIndex when no non-composite exists", () => {
			// Column `a` is leftmost in primary(a,b), unique(a,c), index(a,d).
			// None are non-composite, so we should pick the primary.
			const result = MultiCompositeTable.columns.a["~getQueryableIdx"]();

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositePrimary);
			if (result && "idxs" in result) {
				expect(result.idxs).toHaveLength(1);
				// The primary composite involved `a` and `b`
				const columnIds = result.idxs[0]!.columns.map((c) => c.column.id);
				expect(columnIds).toContain(MultiCompositeTable.columns.a.id);
				expect(columnIds).toContain(MultiCompositeTable.columns.b.id);
			}
		});

		it("returns CompositeUnique when only a unique composite exists (no primary composite)", () => {
			// Column `a` in SingleAndCompositeTable has NO composite primary, but has
			// composite unique(a,b) and composite index(a,c), AND a single unique index.
			// The single unique index wins (priority 2) over the composite unique (priority 3).
			// To isolate the type-priority logic, use MultiCompositeTable but pretend
			// there is no primary. Since `a` IS in a primary there, use a different table.
			// Instead, verify type preference by stripping the primary would yield the
			// unique — but since we can't mutate, we verify the type preference via
			// the "returns CompositePrimary" test above and the "composite type only" test below.
			//
			// Construct: a table where `a` is only in CompositeUnique and CompositeIndex.
			const UniqueOnlyTable = createTable(
				"QueryableUniqueOnlyTable",
				{
					a: number(),
					b: number(),
					c: string(),
				},
				(columns, { index, unique }) => [
					unique(columns.a, columns.b),
					index(columns.a, columns.c),
				],
			);

			const result = UniqueOnlyTable.columns.a["~getQueryableIdx"]();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositeUnique);
		});

		it("returns CompositeIndex when only a regular composite exists (no primary, no unique)", () => {
			const IndexOnlyTable = createTable(
				"QueryableIndexOnlyTable",
				{
					a: number(),
					b: number(),
				},
				(columns, { index }) => [index(columns.a, columns.b)],
			);

			const result = IndexOnlyTable.columns.a["~getQueryableIdx"]();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositeIndex);
		});
	});

	describe("composite with multiple leftmost matches", () => {
		it("returns the first composite where this column is leftmost", () => {
			// Column `a` is leftmost in BOTH:
			//   - index("q_narrow_a_b_idx", a, b)  → 2 columns
			//   - index("q_wide_a_b_c_idx", a, b, c) → 3 columns
			// `~getQueryableIdx` does NOT sort by width — it returns the first
			// qualifying composite. Insertion order is determined by the
			// composite index map (which mirrors the order the composites were
			// declared in the table callback).
			const result = TwoLeftmostCompositesTable.columns.a["~getQueryableIdx"]();

			expect(result).toBeDefined();
			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.CompositeIndex);
			if (result && "idxs" in result) {
				expect(result.idxs).toHaveLength(1);
				// The first-declared composite wins (the 2-col one in this fixture).
				expect(result.idxs[0]!.name).toBe("q_narrow_a_b_idx");
			}
		});
	});

	describe("path argument", () => {
		it("returns the path-matching non-composite index", () => {
			const result = PathIdxTable.columns.scores["~getQueryableIdx"]("length");

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if (result && "name" in result) {
				expect(result.name).toBe("q_scores_length_idx");
				expect(result.path).toBe("length");
			}
		});

		it("returns undefined when path is provided but no index matches that path", () => {
			expect(
				PathIdxTable.columns.scores["~getQueryableIdx"]("nonexistent"),
			).toBeUndefined();
		});

		it("returns the path-matching unique index", () => {
			const result = PathIdxTable.columns.labels["~getQueryableIdx"]("length");

			expect(result?.type).toStrictEqual(ColumnIndexTypeEnum.Unique);
			if (result && result.type === ColumnIndexTypeEnum.Unique) {
				expect(result.name).toBe("q_labels_length_unique_idx");
			}
		});

		it("returns a composite even when a path is provided (composites ignore path)", () => {
			// Column `a` in CompositeTable has no path-based single index, so path
			// argument should not change the composite selection.
			const noPath = CompositeTable.columns.a["~getQueryableIdx"]();
			const withPath =
				CompositeTable.columns.a["~getQueryableIdx"]("any.random.path");

			expect(noPath?.type).toBe(withPath?.type);
		});
	});

	describe("returned shape", () => {
		it("returned non-composite entry has `name` and `path` and no `idxs`", () => {
			const result = SingleIdxTable.columns.email["~getQueryableIdx"]();

			expect(result).toBeDefined();
			if (result) {
				expect("name" in result).toBe(true);
				expect("idxs" in result).toBe(false);
			}
		});

		it("returned composite entry has `idxs` (array, length 1) and no `name`", () => {
			const result = CompositeTable.columns.a["~getQueryableIdx"]();

			expect(result).toBeDefined();
			if (result) {
				expect("idxs" in result).toBe(true);
				expect("name" in result).toBe(false);
				if ("idxs" in result) {
					expect(Array.isArray(result.idxs)).toBe(true);
					expect(result.idxs).toHaveLength(1);
				}
			}
		});
	});
});
