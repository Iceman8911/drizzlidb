import "fake-indexeddb/auto";
import { describe, expect, expectTypeOf, it } from "bun:test";
import { IdbStorageDriver } from "@/adapter/idb";
import {
	array,
	bigint,
	blob,
	boolean,
	date,
	json,
	number,
	serial,
	string,
} from "@/column";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { createMockTableReference } from "../column/shared/test-util";
import {
	createIdxName,
	IDX_BUILDER_INITIALIZERS,
	IdxBuilder,
	IdxBuilderTypeEnum,
} from "./index-builder";
import { createTable } from "./table";

type UserMeta = { foo: string; bar: { baz: number } };

const driver = new IdbStorageDriver();

const mockTable = createMockTableReference("t");

const Users = createTable(
	"Users",
	{
		age: number().validate((age) => age >= 0 && age <= 125),
		gender: string().enum("M", "F", "NB", "NA").default("NA"),
		id: serial(),
		meta: json<UserMeta>(),
		name: string(),
		nullableSeed: number().nullable().default(null),
		seed: number().generated(),
		tags: array<string>(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

describe(IdxBuilder, () => {
	describe("~build() output shapes", () => {
		it("PK single column has no name field", () => {
			const result = Users.c.id;
			const built = IDX_BUILDER_INITIALIZERS.pk().on(result)["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [result],
				type: IdxBuilderTypeEnum.PK,
			});
		});

		it("named secondary index includes explicit name", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx("custom_name_age_idx")
				.on(Users.c.name, Users.c.age)
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.name, Users.c.age],
				name: createIdxName("custom_name_age_idx"),
				type: IdxBuilderTypeEnum.Idx,
			});
		});

		it("default-named secondary index uses template", () => {
			const built = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.name, Users.c.seed)
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.name, Users.c.seed],
				name: createIdxName("Users_name_seed_unique_idx"),
				type: IdxBuilderTypeEnum.Uniq,
			});
		});

		it("keyPath column-like is included in columnLikes and name", () => {
			const kp = Users.c.meta.keyPath("bar.baz");
			const built = IDX_BUILDER_INITIALIZERS.idx().on(kp)["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [kp],
				name: createIdxName("Users_meta.bar.baz_idx"),
				type: IdxBuilderTypeEnum.Idx,
			});
		});

		it("composite index with multiple keyPath column-likes", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.meta.keyPath("foo"), Users.c.meta.keyPath("bar.baz"))
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [
					Users.c.meta.keyPath("foo"),
					Users.c.meta.keyPath("bar.baz"),
				],
				name: createIdxName("Users_meta.foo_meta.bar.baz_idx"),
				type: IdxBuilderTypeEnum.Idx,
			});
		});

		it("multiEntry single array column builds correctly", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.on(Users.c.tags)
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.tags],
				name: createIdxName("Users_tags_multi_entry_idx"),
				type: IdxBuilderTypeEnum.MultiEntry,
			});
		});
	});

	describe(".on() overload validation", () => {
		it("multiEntry .on() accepts a single ArrayColumn", () => {
			const builder = IDX_BUILDER_INITIALIZERS.multiEntry();
			const result = builder.on(Users.c.tags);

			expect(result).toBe(builder);
		});
	});

	describe("rejection paths", () => {
		it("rejects a computed column as a regular index", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"ComputedTable",
						{
							a: number(),
							c: number().computed((builder) => builder.map(() => 1)),
						},
						({ c }) => [
							// @ts-expect-error — computed columns should be rejected
							IDX_BUILDER_INITIALIZERS.pk().on(c),
							// @ts-expect-error — computed columns should be rejected
							IDX_BUILDER_INITIALIZERS.idx().on(c),
						],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects serial column in a composite primary key", () => {
			expectToThrowDrizzlidbError(() => {
				// @ts-expect-error — serial + non-serial composite bypasses TS overloads
				IDX_BUILDER_INITIALIZERS.pk().on(Users.c.id, Users.c.name);
			}, DrizzlidbErrorCodeEnum.InvalidSchema);
		});

		it("rejects nullable column as primary key", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error — nullable columns should be rejected in primary keys
				() => IDX_BUILDER_INITIALIZERS.pk().on(Users.c.nullableSeed),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects index with no .on() call", () => {
			expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.idx()["~build"](),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects >1 primary key in createTable callback", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"DoublePK",
						{ a: number(), b: number() },
						(cols, { pk }) => [pk().on(cols.a), pk().on(cols.b)],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects composite containing a serial column as secondary index", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"SerialComposite",
						{ id: serial(), name: string() },
						(cols, { idx }) => [
							IDX_BUILDER_INITIALIZERS.pk().on(cols.id),
							idx().on(cols.id, cols.name),
						],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable boolean column as a regular index", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"BoolIdx",
						{ flag: boolean(), name: string() },
						({ name, flag }, { pk, index }) => [
							pk().on(name),
							index().on(flag),
						],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable boolean column as a primary key", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable("BoolPk", { flag: boolean() }, ({ flag }, { pk }) => [
						pk().on(flag),
					]),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable bigint column as a regular index", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"BigIntIdx",
						{ n: bigint(), name: string() },
						({ name, n }, { pk, index }) => [pk().on(name), index().on(n)],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe("indexability acceptance (opt-in codec columns)", () => {
		it("accepts an indexable boolean column as a regular index", () => {
			const col = boolean({ indexable: true })["~build"](mockTable, "flag");
			const built = IDX_BUILDER_INITIALIZERS.idx().on(col)["~build"]();

			expect(built.columnLikes).toHaveLength(1);
			expect(built.columnLikes[0]).toBe(col);
		});

		it("accepts an indexable boolean column as a unique index", () => {
			const col = boolean({ indexable: true })["~build"](mockTable, "flag");
			const built = IDX_BUILDER_INITIALIZERS.unique().on(col)["~build"]();

			expect(built.columnLikes).toHaveLength(1);
			expect(built.columnLikes[0]).toBe(col);
			expect(built.type).toBe(IdxBuilderTypeEnum.Uniq);
		});

		it("accepts an indexable bigint column as a primary key", () => {
			const col = bigint({ indexable: true })["~build"](mockTable, "n");
			const built = IDX_BUILDER_INITIALIZERS.pk().on(col)["~build"]();

			expect(built.columnLikes).toHaveLength(1);
			expect(built.columnLikes[0]).toBe(col);
			expect(built.type).toBe(IdxBuilderTypeEnum.PK);
		});

		it("accepts natively-indexable string column", () => {
			expect(() => {
				IDX_BUILDER_INITIALIZERS.idx()
					.on(string()["~build"](mockTable, "s"))
					["~build"]();
			}).not.toThrow();
		});

		it("accepts natively-indexable number column", () => {
			expect(() => {
				IDX_BUILDER_INITIALIZERS.idx()
					.on(number()["~build"](mockTable, "n"))
					["~build"]();
			}).not.toThrow();
		});

		it("accepts natively-indexable date column as primary key", () => {
			expect(() => {
				IDX_BUILDER_INITIALIZERS.pk()
					.on(date()["~build"](mockTable, "d"))
					["~build"]();
			}).not.toThrow();
		});
	});

	describe("type-level rejection gates", () => {
		it("rejects a non-indexable boolean column on a regular index", () => {
			const col = boolean()["~build"](mockTable, "flag");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — boolean() is not indexable
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable boolean column on a unique index", () => {
			const col = boolean()["~build"](mockTable, "flag");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — boolean() is not indexable
				() => IDX_BUILDER_INITIALIZERS.uniq().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable boolean column on a primary key", () => {
			const col = boolean()["~build"](mockTable, "flag");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — boolean() is not indexable
				() => IDX_BUILDER_INITIALIZERS.pk().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable bigint column on a regular index", () => {
			const col = bigint()["~build"](mockTable, "n");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — bigint() is not indexable
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable bigint column on a unique index", () => {
			const col = bigint()["~build"](mockTable, "n");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — bigint() is not indexable
				() => IDX_BUILDER_INITIALIZERS.uniq().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a non-indexable bigint column on a primary key", () => {
			const col = bigint()["~build"](mockTable, "n");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — bigint() is not indexable
				() => IDX_BUILDER_INITIALIZERS.pk().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a blob column on a regular index", () => {
			const col = blob()["~build"](mockTable, "b");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — blob is not indexable without a keyPath
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a json column on a regular index", () => {
			const col = json()["~build"](mockTable, "j");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — json is not indexable without a keyPath
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a computed column on a regular index", () => {
			const col = number()
				.computed((builder) => builder.map(() => 1))
				["~build"](mockTable, "c");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — computed columns are not indexable
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a composite containing one non-indexable column", () => {
			const flag = boolean()["~build"](mockTable, "flag");
			const name = string()["~build"](mockTable, "name");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — boolean() in a composite is not indexable
				() => IDX_BUILDER_INITIALIZERS.idx().on(name, flag),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a nullable column in a primary key", () => {
			const col = number().nullable()["~build"](mockTable, "n");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — nullable columns cannot be a primary key
				() => IDX_BUILDER_INITIALIZERS.pk().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a nullable column in a composite primary key", () => {
			const a = string()["~build"](mockTable, "a");
			const b = number().nullable()["~build"](mockTable, "b");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — nullable columns cannot be part of a primary key
				() => IDX_BUILDER_INITIALIZERS.pk().on(a, b),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a serial column in a composite primary key", () => {
			const a = serial()["~build"](mockTable, "id");
			const b = string()["~build"](mockTable, "name");
			expectToThrowDrizzlidbError(
				// @ts-expect-error — serial columns cannot be in a composite primary key
				() => IDX_BUILDER_INITIALIZERS.pk().on(a, b),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("accepts indexable boolean/bigint and keyPath column-likes on all builder kinds (type-level)", () => {
			const flag = boolean({ indexable: true })["~build"](mockTable, "flag");
			const n = bigint({ indexable: true })["~build"](mockTable, "n");
			const name = string()["~build"](mockTable, "name");
			const meta = json<UserMeta>()["~build"](mockTable, "meta");

			IDX_BUILDER_INITIALIZERS.idx().on(flag);
			IDX_BUILDER_INITIALIZERS.uniq().on(flag);
			IDX_BUILDER_INITIALIZERS.pk().on(n);
			IDX_BUILDER_INITIALIZERS.idx().on(meta.keyPath("foo"));
			IDX_BUILDER_INITIALIZERS.pk().on(name);
		});
	});

	describe("index-name typing", () => {
		it("auto-named regular index produces literal IdxName", () => {
			const T = createTable(
				"NameTable",
				{ id: serial(), name: string() },
				({ id, name }, { pk, index }) => [pk().on(id), index().on(name)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<"NameTable_name_idx">();
		});

		it("auto-named composite index joins keyPaths with underscores", () => {
			const T = createTable(
				"CompositeName",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, index }) => [pk().on(id), index().on(a, b)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<"CompositeName_a_b_idx">();
		});

		it("multiEntry explicit-name branch keeps the literal name", () => {
			const T = createTable(
				"MultiEntryT",
				{ id: serial(), tags: array<string>() },
				({ id, tags }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry("custom_tags_idx").on(tags),
				],
			);

			expect([...T.skMap.keys()]).toContain(createIdxName("custom_tags_idx"));
		});

		it("explicit names are kept verbatim in the built result", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx("explicit_idx")
				.on(Users.c.name)
				["~build"]();

			expect(built).toMatchObject({ name: createIdxName("explicit_idx") });
		});
	});

	describe("createTable index callback", () => {
		it("receives IDX_BUILDER_INITIALIZERS and columns, returns builders", () => {
			const TableWithIndexes = createTable(
				"TableWithIndexes",
				{
					id: serial(),
					meta: json<UserMeta>().nullable(),
					name: string(),
					seed: number().generated(),
				},
				({ id, name, seed, meta }, { index, unique, pk }) => [
					pk().on(id),
					index().on(name),
					unique().on(seed),
					index().on(meta.keyPath("foo"), meta.keyPath("bar.baz")),
				],
			);

			expect(TableWithIndexes.name).toBe("TableWithIndexes");
			expect(Object.keys(TableWithIndexes.columns)).toStrictEqual([
				"id",
				"meta",
				"name",
				"seed",
			]);
		});

		it("composite PK via createTable callback works", () => {
			const OrderAndProducts = createTable(
				"OrderAndProducts",
				{
					orderId: string(),
					productId: string(),
				},
				(columns, { pk }) => [pk().on(columns.orderId, columns.productId)],
			);

			expect(OrderAndProducts.name).toBe("OrderAndProducts");
			expect(Object.keys(OrderAndProducts.columns)).toStrictEqual([
				"orderId",
				"productId",
			]);
		});
	});

	describe("live storage integration", () => {
		it("initializes a table with a composite PK during onUpgrade", async () => {
			const dbName = "test-composite-pk";

			const OrderAndProducts = createTable(
				"OrderAndProducts",
				{
					orderId: string(),
					productId: string(),
				},
				(columns, { pk }) => [pk().on(columns.orderId, columns.productId)],
			);

			await driver.open(dbName, {
				async onUpgrade({ adapter, trx }) {
					await OrderAndProducts["~init"](adapter, trx);
				},
			});

			await driver.destroy(dbName);
		});

		it("initializes a table with secondary + keyPath indexes during onUpgrade", async () => {
			const dbName = "test-secondary-indexes";

			const TestTable = createTable(
				"TestTable",
				{
					id: serial(),
					meta: json<UserMeta>().nullable(),
					name: string(),
					seed: number().generated(),
				},
				({ id, name, seed, meta }, { index, unique, pk }) => [
					pk().on(id),
					index().on(name),
					unique().on(seed),
					index().on(meta.keyPath("foo"), meta.keyPath("bar.baz")),
				],
			);

			await driver.open(dbName, {
				async onUpgrade({ adapter, trx }) {
					await TestTable["~init"](adapter, trx);
				},
			});

			expect(true).toBe(true);

			await driver.destroy(dbName);
		});

		it("initializes a table with an indexable bigint primary key during onUpgrade", async () => {
			const dbName = "test-indexable-bigint-pk";

			const BigIntPk = createTable(
				"BigIntPk",
				{ id: bigint({ indexable: true }) },
				({ id }, { pk }) => [pk().on(id)],
			);

			await driver.open(dbName, {
				async onUpgrade({ adapter, trx }) {
					await BigIntPk["~init"](adapter, trx);
				},
			});

			expect(true).toBe(true);

			await driver.destroy(dbName);
		});

		it("initializes a table with an indexable boolean secondary index during onUpgrade", async () => {
			const dbName = "test-indexable-boolean-index";

			const BoolIdx = createTable(
				"BoolIdx",
				{
					active: boolean({ indexable: true }),
					name: string(),
				},
				({ name, active }, { pk, index }) => [
					pk().on(name),
					index().on(active),
				],
			);

			await driver.open(dbName, {
				async onUpgrade({ adapter, trx }) {
					await BoolIdx["~init"](adapter, trx);
				},
			});

			expect(true).toBe(true);

			await driver.destroy(dbName);
		});
	});

	describe("table-name threading (type-level)", () => {
		it("built columns carry the table name as a literal", () => {
			type UsersIdTableName = (typeof Users)["columns"]["id"]["table"]["name"];

			expectTypeOf<UsersIdTableName>().toEqualTypeOf<"Users">();
		});

		it("created-table columns carry the table name as a literal", () => {
			const LiteralTable = createTable(
				"LitTable",
				{ id: serial(), name: string() },
				({ id }, { pk }) => [pk().on(id)],
			);

			type BuiltName =
				(typeof LiteralTable)["columns"]["name"]["table"]["name"];

			expectTypeOf<BuiltName>().toEqualTypeOf<"LitTable">();
		});
	});
});
