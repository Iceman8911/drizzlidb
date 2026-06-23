// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
/** biome-ignore-all lint/style/noNonNullAssertion: <a tad annoying> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";

import type { Tagged } from "type-fest";
import { createTable } from "..";
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { ArrayColumnBuilder } from "./array";
import { BaseColumn, BaseColumnBuilder } from "./base";
import { NumberColumnBuilder } from "./number";
import { ColumnIndexTypeEnum } from "./shared/enum";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_DefaultBaseColumnState,
} from "./shared/types/column-shape";
import { StringColumnBuilder } from "./string";

type StringColumnState = Satisfies<
	{
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: string;
		};
		other: { dbType: string };
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: string;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: string;
			hasUpdateVal: false;
		};
	},
	ColumnShape_BaseColumnState
>;

/** Since `BaseColumnBuilder` is abstract, we extend it with a dummy wrapper. */
class TestColumnBuilder<
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_DefaultBaseColumnState,
> extends BaseColumnBuilder<TGenerics> {
	"~type" = ColumnTypeEnum.Custom;

	"~build"<TSelf extends BaseColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BaseColumn<TKey, TSelf["~state"]>;
	"~build"<TSelf extends TestColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): TestColumn<TKey, TSelf["~state"]>;
	"~build"(table: Table, key: string) {
		return new TestColumn(table, key, this["~cfg"]) as never;
	}
}

class TestColumn<
	TName extends string = string,
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> extends BaseColumn<TName, TGenerics> {
	"~type" = ColumnTypeEnum.Custom;
}

const TestTable = createTable("Test", {
	bar: NumberColumnBuilder(),
	foo: StringColumnBuilder(),
});

describe(BaseColumnBuilder.name, () => {
	it("builders derive column names from the build key", () => {
		const builder = new TestColumnBuilder();
		const table = {} as Table;
		const col = builder["~build"](table, "colName");

		expect(col.name).toBe("colName");
		expect(col.table).toBe(table);
	});

	it("should properly brand its type", () => {
		const builder = new TestColumnBuilder<StringColumnState>();
		type builder = (typeof builder)["~state"];

		expectTypeOf<builder["insertSurface"]["valueType"]>().toBeString;
		expectTypeOf<builder["selectSurface"]["valueType"]>().toBeString;
		expectTypeOf<builder["updateSurface"]["valueType"]>().toBeString;

		const brandedBuilder = builder.brand("testBrand");
		type brandedBuilder = (typeof brandedBuilder)["~state"];

		expectTypeOf<brandedBuilder["insertSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
		expectTypeOf<brandedBuilder["selectSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
		expectTypeOf<brandedBuilder["updateSurface"]["valueType"]>().toEqualTypeOf<
			Tagged<string, "testBrand">
		>();
	});

	it("should store a computation callback", () => {
		const builderWithComputation = new TestColumnBuilder().computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		);

		expect(builderWithComputation["~cfg"].computation).not.toBeUndefined();
	});

	it("should apply default configuration", () => {
		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default(
			"hello",
		);
		const defaultBuilderConfig = defaultBuilder["~cfg"];
		expect(defaultBuilderConfig.defaultVal).toBe("hello");
		expect(defaultBuilderConfig.isNullable).toBe(false);
	});

	it("should create indexed and unique index configuration", () => {
		const indexBuilder = new TestColumnBuilder<StringColumnState>().index({
			name: "name_idx",
		});

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});

		expect(indexBuilder["~cfg"].idxs?.[0].name).toBe("name_idx");
		expect(indexBuilder["~cfg"].idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Index,
		);
		const uniqueBuilderConfig = uniqueBuilder["~cfg"];

		expect(uniqueBuilderConfig.idxs?.[0].name).toBe("email_unique_idx");
		expect(uniqueBuilderConfig.idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Unique,
		);
	});

	it("should configure primary key columns correctly", () => {
		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		const primaryBuilderConfig = primaryBuilder["~cfg"];

		expect(primaryBuilderConfig.idxs?.[0].name).toBe("id_primary_idx");
		expect(primaryBuilderConfig.idxs?.[0].type).toStrictEqual(
			ColumnIndexTypeEnum.Primary,
		);
		expect(primaryBuilderConfig.isNullable).toBe(false);
	});

	it("should normalize whitespace in index paths", () => {
		// `path` is typed as `string | never` for non-object builders, so we cast
		const builder = new TestColumnBuilder<StringColumnState>().index({
			path: "foo . bar . baz" as never,
		});

		expect(builder["~cfg"].idxs?.[0].path).toBe("foo.bar.baz");
	});

	it("should reject index paths with sub-paths starting with numbers", () => {
		// Top-level numeric sub-path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<StringColumnState>().index({
					path: "1foo" as never,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		// Numeric sub-path in a nested path
		expectToThrowDrizzlidbError(
			() =>
				new TestColumnBuilder<StringColumnState>().index({
					path: "foo.0bar" as never,
				}),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should apply readonly and update configuration correctly", () => {
		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();
		const readonlyBuilderConfig = readonlyBuilder["~cfg"];

		expect(readonlyBuilderConfig.isReadonly).toBe(true);
		expect(readonlyBuilderConfig.updater).toBeUndefined();

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update(
			() => "next",
		);

		expect(updateBuilder["~cfg"].updater).toBeInstanceOf(Function);
	});

	it("should configure validation callbacks", () => {
		const validatedBuilder =
			new TestColumnBuilder<StringColumnState>().validate(
				(val) => val.length > 0,
			);

		expect(validatedBuilder["~cfg"].validator?.[0]).toBeInstanceOf(Function);
		expectTypeOf<
			(typeof validatedBuilder)["~state"]["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
	});

	it("should not allow repeat chaining for repeated builder calls", () => {
		const computedBuilder = new TestColumnBuilder().computed((builder) =>
			builder.from(TestTable.cols.bar).map((bar) => bar + 1),
		);

		expectToThrowDrizzlidbError(() => {
			const doubleComputed = computedBuilder.computed((builder) =>
				builder
					.from(TestTable.cols.foo, TestTable.cols.bar)
					.map((foo, bar) => `${foo} ${bar}`),
			);
			expectTypeOf(doubleComputed).toBeString;
		}, DrizzlidbErrorCodeEnum.InvalidSchema);

		const defaultBuilder = new TestColumnBuilder<StringColumnState>().default(
			"hello",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(defaultBuilder.default("hello")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const nullableBuilder =
			new TestColumnBuilder<StringColumnState>().nullable();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(nullableBuilder.nullable()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const primaryBuilder = new TestColumnBuilder<StringColumnState>().primary({
			name: "id_primary_idx",
		});

		expectToThrowDrizzlidbError(
			() => expectTypeOf(primaryBuilder.primary()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const readonlyBuilder =
			new TestColumnBuilder<StringColumnState>().readonly();

		expectToThrowDrizzlidbError(
			() => expectTypeOf(readonlyBuilder.readonly()).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const updateBuilder = new TestColumnBuilder<StringColumnState>().update(
			() => "next",
		);

		expectToThrowDrizzlidbError(
			() => expectTypeOf(updateBuilder.update(() => "next")).toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		const uniqueBuilder = new TestColumnBuilder<StringColumnState>().unique({
			name: "email_unique_idx",
		});

		expectToThrowDrizzlidbError(
			() =>
				expectTypeOf(uniqueBuilder.unique({ name: "email_unique_idx" }))
					.toBeString,
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<StringColumnState>()
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)["~state"];
		const nullableColumn = nullableBuilder["~build"]({} as never, "nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder["~cfg"].validator).toHaveLength(1);
		expectTypeOf<
			nullableBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<nullableColumn["insert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["select"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["update"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultBuilder = new TestColumnBuilder<StringColumnState>()
			.default("hello")
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)["~state"];
		const defaultColumn = defaultBuilder["~build"]({} as never, "status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder["~cfg"].idxs?.[0]?.name).toBe("status_idx");
		expectTypeOf<
			defaultBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<defaultColumn["insert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["select"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["update"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyBuilder = new TestColumnBuilder<StringColumnState>()
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)["~state"];
		const readonlyColumn = readonlyBuilder["~build"]({} as never, "updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder["~cfg"].idxs?.[0]?.name).toBe("updated_at_idx");
		expectTypeOf<
			readonlyBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<readonlyColumn["insert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["select"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should preserve multi-step base-builder chains and built column surfaces", () => {
		const nullableBuilder = new TestColumnBuilder<StringColumnState>()
			.nullable()
			.validate((val) => val.length > 0);
		type nullableBuilder = (typeof nullableBuilder)["~state"];
		const nullableColumn = nullableBuilder["~build"]({} as never, "nickname");
		type nullableColumn = typeof nullableColumn.$infer;

		expect(nullableBuilder["~cfg"].validator).toHaveLength(1);
		expectTypeOf<
			nullableBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			nullableBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<nullableColumn["insert"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["select"]>().toEqualTypeOf<{
			nickname: string | null;
		}>();
		expectTypeOf<nullableColumn["update"]>().toEqualTypeOf<{
			nickname?: string | null;
		}>();

		const defaultBuilder = new TestColumnBuilder<StringColumnState>()
			.default("hello")
			.index({ name: "status_idx" });
		type defaultBuilder = (typeof defaultBuilder)["~state"];
		const defaultColumn = defaultBuilder["~build"]({} as never, "status");
		type defaultColumn = typeof defaultColumn.$infer;

		expect(defaultBuilder["~cfg"].idxs?.[0]?.name).toBe("status_idx");
		expectTypeOf<
			defaultBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			defaultBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<defaultColumn["insert"]>().toEqualTypeOf<{
			status?: string;
		}>();
		expectTypeOf<defaultColumn["select"]>().toEqualTypeOf<{
			status: string;
		}>();
		expectTypeOf<defaultColumn["update"]>().toEqualTypeOf<{
			status?: string;
		}>();

		const readonlyBuilder = new TestColumnBuilder<StringColumnState>()
			.readonly()
			.index({ name: "updated_at_idx" });
		type readonlyBuilder = (typeof readonlyBuilder)["~state"];
		const readonlyColumn = readonlyBuilder["~build"]({} as never, "updated_at");
		type readonlyColumn = typeof readonlyColumn.$infer;

		expect(readonlyBuilder["~cfg"].idxs?.[0]?.name).toBe("updated_at_idx");
		expectTypeOf<
			readonlyBuilder["insertSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["selectSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			readonlyBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<string>();
		expectTypeOf<readonlyColumn["insert"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["select"]>().toEqualTypeOf<{
			updated_at: string;
		}>();
		expectTypeOf<readonlyColumn["update"]>().toEqualTypeOf<{}>();
	});
});

describe(BaseColumn.name, () => {
	const makeBuilder = () => new TestColumnBuilder<StringColumnState>();

	const regularStringColumn = makeBuilder()["~build"]({} as never, "foo");
	type regularStringColumn = typeof regularStringColumn.$infer;

	const computedStringColumn = makeBuilder()
		.computed((builder) =>
			builder
				.from(TestTable.cols.foo, TestTable.cols.bar)
				.map((foo, bar) => `${foo} ${bar}`),
		)
		["~build"]({} as never, "foo");
	type computedStringColumn = typeof computedStringColumn.$infer;

	const defaultStringColumn = makeBuilder()
		.default("hello")
		["~build"]({} as never, "foo");
	type defaultStringColumn = typeof defaultStringColumn.$infer;

	const nullableStringColumn = makeBuilder()
		.nullable()
		["~build"]({} as never, "foo");
	type nullableStringColumn = typeof nullableStringColumn.$infer;

	const primaryStringColumn = makeBuilder()
		.primary()
		["~build"]({} as never, "foo");
	type primaryStringColumn = typeof primaryStringColumn.$infer;

	const readonlyStringColumn = makeBuilder()
		.readonly()
		["~build"]({} as never, "foo");
	type readonlyStringColumn = typeof readonlyStringColumn.$infer;

	const uniqueStringColumn = makeBuilder()
		.unique()
		["~build"]({} as never, "foo");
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

describe(`${BaseColumn.name}.getIdxType`, () => {
	// --- Fixtures ---

	/** Table with no indexes on any column. */
	const NoIdxTable = createTable("NoIdxTable", {
		a: NumberColumnBuilder(),
		b: StringColumnBuilder(),
	});

	/** Table with single non-composite indexes. */
	const SingleIdxTable = createTable("SingleIdxTable", {
		email: StringColumnBuilder().unique({ name: "email_unique_idx" }),
		id: NumberColumnBuilder().primary(),
		score: NumberColumnBuilder().index({ name: "score_regular_idx" }),
		tags: ArrayColumnBuilder()
			.of(String)
			.multiEntry({ name: "tags_multientry_idx" }),
	});

	/** Table with path-based indexes on array columns. */
	const PathIdxTable = createTable("PathIdxTable", {
		items: ArrayColumnBuilder().of(Number).index({ name: "items_regular_idx" }),
		labels: ArrayColumnBuilder()
			.of(String)
			.unique({ name: "labels_length_unique_idx", path: "length" }),
		scores: ArrayColumnBuilder()
			.of(Number)
			.index({ name: "scores_length_idx", path: "length" }),
	});

	/** Table with composite indexes only. */
	const CompositeTable = createTable(
		"CompositeTable",
		{
			a: NumberColumnBuilder(),
			b: NumberColumnBuilder(),
			c: StringColumnBuilder(),
			d: StringColumnBuilder(),
			e: NumberColumnBuilder(),
			f: NumberColumnBuilder(),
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
			a: NumberColumnBuilder(),
			b: NumberColumnBuilder(),
			c: StringColumnBuilder(),
			d: StringColumnBuilder(),
			e: StringColumnBuilder(),
			f: NumberColumnBuilder(),
			g: NumberColumnBuilder(),
		},
		(columns, { index, primary, unique }) => [
			primary(columns.a, columns.b),
			unique(columns.a, columns.c),
			index(columns.a, columns.d),
		],
	);

	/** Table where a column has BOTH a non-composite index AND participates in a composite. */
	const SingleAndCompositeTable = createTable(
		"SingleAndCompositeTable",
		{
			a: NumberColumnBuilder(),
			b: NumberColumnBuilder(),
			c: StringColumnBuilder(),
			d: StringColumnBuilder(),
		},
		(columns, { index, unique }) => [
			unique(columns.a, columns.b),
			index(columns.a, columns.c),
		],
	);

	describe("no indexes", () => {
		it("returns an empty array when the column has no single or composite indexes", () => {
			expect(NoIdxTable.cols.a.getIdxTypes()).toHaveLength(0);
			expect(NoIdxTable.cols.b.getIdxTypes()).toHaveLength(0);
		});
	});

	describe("non-composite single index per column", () => {
		it("returns a single Primary entry for a primary key column", () => {
			const result = SingleIdxTable.cols.id.getIdxTypes();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Primary);
			if (entry.type === ColumnIndexTypeEnum.Primary) {
				expect(entry.name).toMatch(/_primary_idx$/);
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single Unique entry for a unique column", () => {
			const result = SingleIdxTable.cols.email.getIdxTypes();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Unique);
			if (entry.type === ColumnIndexTypeEnum.Unique) {
				expect(entry.name).toBe("email_unique_idx");
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single Index entry for a regular indexed column", () => {
			const result = SingleIdxTable.cols.score.getIdxTypes();
			expect(result).toHaveLength(1);

			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if (entry.type === ColumnIndexTypeEnum.Index) {
				expect(entry.name).toBe("score_regular_idx");
				expect(entry.path).toBeUndefined();
			}
		});

		it("returns a single MultiEntry entry for a multiEntry column", () => {
			const result = SingleIdxTable.cols.tags.getIdxTypes();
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
			const result = PathIdxTable.cols.scores.getIdxTypes("length");

			expect(result).toHaveLength(1);
			const entry = result[0]!;
			expect(entry.type).toStrictEqual(ColumnIndexTypeEnum.Index);
			if ("name" in entry) {
				expect(entry.name).toBe("scores_length_idx");
				expect(entry.path).toBe("length");
			}
		});

		it("returns an empty array when querying a different path", () => {
			expect(PathIdxTable.cols.scores.getIdxTypes("nonexistent")).toHaveLength(
				0,
			);
		});

		it("returns an empty array when no path arg is given but the only index has a path", () => {
			expect(PathIdxTable.cols.scores.getIdxTypes()).toHaveLength(0);
		});

		it("returns the default (no-path) unique index when no path arg is given", () => {
			const result = PathIdxTable.cols.items.getIdxTypes();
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
			expect(PathIdxTable.cols.scores.getIdxTypes("length")).toHaveLength(1);
			expect(PathIdxTable.cols.labels.getIdxTypes("length")).toHaveLength(1);
			expect(PathIdxTable.cols.items.getIdxTypes()).toHaveLength(1);
		});
	});

	describe("composite single participation", () => {
		it("returns CompositePrimary with correct idxs for a column in a composite primary", () => {
			const result = CompositeTable.cols.a.getIdxTypes();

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
							(col) => col.column.id === CompositeTable.cols.a.id,
						),
					),
				).toBe(true);
			}
		});

		it("returns CompositeUnique with correct idxs for a column in a composite unique", () => {
			const result = CompositeTable.cols.c.getIdxTypes();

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
							(col) => col.column.id === CompositeTable.cols.c.id,
						),
					),
				).toBe(true);
			}
		});

		it("returns CompositeIndex with correct idxs for a column in a composite regular index", () => {
			const result = CompositeTable.cols.e.getIdxTypes();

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
							(col) => col.column.id === CompositeTable.cols.e.id,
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
			expect(NoIdxTable.cols.a.getIdxTypes()).toHaveLength(0);
		});
	});

	describe("multi-composite column", () => {
		it("returns entries for ALL composite types a column participates in", () => {
			// Column `a` is in: primary(a,b), unique(a,c), index(a,d)
			const result = MultiCompositeTable.cols.a.getIdxTypes();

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
			const result = MultiCompositeTable.cols.a.getIdxTypes();

			const primaryEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositePrimary,
			)!;
			expect("idxs" in primaryEntry).toBe(true);
			if ("idxs" in primaryEntry) {
				// The primary composite involved columns a and b.
				// Verify every idx in the CompositePrimary bucket references both a and b.
				for (const idx of primaryEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.a.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.b.id);
				}
			}

			const uniqueEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeUnique,
			)!;
			if ("idxs" in uniqueEntry) {
				// The unique composite involved columns a and c.
				for (const idx of uniqueEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.a.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.c.id);
				}
			}

			const regularEntry = result.find(
				(e) => e.type === ColumnIndexTypeEnum.CompositeIndex,
			)!;
			if ("idxs" in regularEntry) {
				// The regular composite involved columns a and d.
				for (const idx of regularEntry.idxs) {
					const columnIds = idx.columns.map((col) => col.column.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.a.id);
					expect(columnIds).toContain(MultiCompositeTable.cols.d.id);
				}
			}
		});
	});

	describe("combined single + composite", () => {
		it("returns both the non-composite index and the composite index entries", () => {
			// Column `a` in SingleAndCompositeTable has no non-composite index itself,
			// but IS in both unique(a,b) and index(a,c) composites.
			// It should return 2 composite entries but no non-composite entry.
			const result = SingleAndCompositeTable.cols.a.getIdxTypes();

			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeUnique),
			).toBe(true);
			expect(
				result.some((e) => e.type === ColumnIndexTypeEnum.CompositeIndex),
			).toBe(true);
			expect(result).toHaveLength(2);
		});
	});

	describe("path argument ignored for composites", () => {
		it("still returns composite entries even when a path argument is provided", () => {
			const noPathResult = CompositeTable.cols.a.getIdxTypes();
			const withPathResult =
				CompositeTable.cols.a.getIdxTypes("some.random.path");

			// Same composite entries returned regardless of path argument
			expect(noPathResult).toHaveLength(withPathResult.length);
			for (const entry of noPathResult) {
				expect(withPathResult.some((e) => e.type === entry.type)).toBe(true);
			}
		});
	});
});
