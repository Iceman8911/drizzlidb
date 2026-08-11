// biome-ignore-all lint/suspicious/noExplicitAny: <fake-indexeddb polyfills indexedDB globally>
import "fake-indexeddb/auto";

import { describe, expect, it } from "bun:test";
import { IdbStorageDriver } from "@/adapter/idb";
import {
	array,
	bigint,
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
	IDX_BUILDER_INITIALIZERS,
	IdxBuilder,
	IdxBuilderTypeEnum,
	type IdxName,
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
		meta: json<UserMeta>().nullable(),
		name: string(),
		seed: number().generated(),
		tags: array<string>(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

describe(IdxBuilder, () => {
	describe("factory + alias coverage", () => {
		it("idx and index return builders with ~type Idx", () => {
			const { idx, index } = IDX_BUILDER_INITIALIZERS;
			expect(idx()["~type"]).toBe(IdxBuilderTypeEnum.Idx);
			expect(index()["~type"]).toBe(IdxBuilderTypeEnum.Idx);
		});

		it("uniq and unique return builders with ~type Uniq", () => {
			const { uniq, unique } = IDX_BUILDER_INITIALIZERS;
			expect(uniq()["~type"]).toBe(IdxBuilderTypeEnum.Uniq);
			expect(unique()["~type"]).toBe(IdxBuilderTypeEnum.Uniq);
		});

		it("multiEntry returns a builder with ~type MultiEntry", () => {
			expect(IDX_BUILDER_INITIALIZERS.multiEntry()["~type"]).toBe(
				IdxBuilderTypeEnum.MultiEntry,
			);
		});

		it("pk and primaryKey return builders with ~type PK", () => {
			const { pk, primaryKey } = IDX_BUILDER_INITIALIZERS;
			expect(pk()["~type"]).toBe(IdxBuilderTypeEnum.PK);
			expect(primaryKey()["~type"]).toBe(IdxBuilderTypeEnum.PK);
		});
	});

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
				name: "custom_name_age_idx" as IdxName,
				type: IdxBuilderTypeEnum.Idx,
			});
		});

		it("default-named secondary index uses template", () => {
			const built = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.name, Users.c.seed)
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.name, Users.c.seed],
				name: "Users_name_seed_unique_idx" as IdxName,
				type: IdxBuilderTypeEnum.Uniq,
			});
		});

		it("keyPath column-like is included in columnLikes and name", () => {
			const kp = Users.c.meta.keyPath("bar.baz");
			const built = IDX_BUILDER_INITIALIZERS.idx().on(kp)["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [kp],
				name: "Users_meta.bar.baz_idx" as IdxName,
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
				name: "Users_meta.foo_meta.bar.baz_idx" as IdxName,
				type: IdxBuilderTypeEnum.Idx,
			});
		});

		it("multiEntry single array column builds correctly", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.on(Users.c.tags)
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.tags],
				name: "Users_tags_multi_entry_idx" as IdxName,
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
							IDX_BUILDER_INITIALIZERS.pk().on(c),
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
				() => IDX_BUILDER_INITIALIZERS.pk().on(Users.c.meta),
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

		it("accepts natively-indexable types without any opt-in", () => {
			expect(() => {
				IDX_BUILDER_INITIALIZERS.idx()
					.on(string()["~build"](mockTable, "s"))
					["~build"]();
				IDX_BUILDER_INITIALIZERS.idx()
					.on(number()["~build"](mockTable, "n"))
					["~build"]();
				IDX_BUILDER_INITIALIZERS.pk()
					.on(date()["~build"](mockTable, "d"))
					["~build"]();
			}).not.toThrow();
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
});
