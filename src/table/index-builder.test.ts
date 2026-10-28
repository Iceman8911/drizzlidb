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
				didAutoName: true,
				name: createIdxName("Users_name_seed_unique_idx"),
				type: IdxBuilderTypeEnum.Uniq,
			});
		});

		it("keyPath column-like is included in columnLikes and name", () => {
			const kp = Users.c.meta.keyPath("bar.baz");
			const built = IDX_BUILDER_INITIALIZERS.idx().on(kp)["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [kp],
				didAutoName: true,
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
				didAutoName: true,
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
				didAutoName: true,
				name: createIdxName("Users_tags_multi_entry_idx"),
				type: IdxBuilderTypeEnum.MultiEntry,
			});
		});

		it("multiEntry + unique builds correctly with a distinct auto-generated name", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.on(Users.c.tags)
				.unique()
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.tags],
				didAutoName: true,
				isUnique: true,
				name: createIdxName("Users_tags_unique_multi_entry_idx"),
				type: IdxBuilderTypeEnum.MultiEntry,
			});
		});

		it("multiEntry + unique keeps an explicit name verbatim", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry("custom_uniq_tags_idx")
				.on(Users.c.tags)
				.unique()
				["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.tags],
				isUnique: true,
				name: createIdxName("custom_uniq_tags_idx"),
				type: IdxBuilderTypeEnum.MultiEntry,
			});
		});
		it("multiEntry .unique() is idempotent and callable before .on()", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.unique()
				.unique()
				.on(Users.c.tags)
				["~build"]();

			expect(built.isUnique).toBe(true);
			expect(built.name).toBe(
				createIdxName("Users_tags_unique_multi_entry_idx"),
			);
		});
	});

	describe(".on() overload validation", () => {
		it("multiEntry .on() accepts a single ArrayColumn", () => {
			const builder = IDX_BUILDER_INITIALIZERS.multiEntry();
			const result = builder.on(Users.c.tags);
			const built = result["~build"]();

			expect(built.type).toBe(IdxBuilderTypeEnum.MultiEntry);
			expect(built.columnLikes).toStrictEqual([Users.c.tags]);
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

		it("rejects duplicate column-likes in a regular index", () => {
			expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.idx().on(Users.c.name, Users.c.name),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects duplicate column-likes in a unique index", () => {
			expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.uniq().on(Users.c.name, Users.c.name),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects duplicate column-likes in a primary key", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error - duplicate column-likes should be rejected
				() => IDX_BUILDER_INITIALIZERS.pk().on(Users.c.id, Users.c.id),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects duplicate non-serial column-likes in a primary key", () => {
			expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.pk().on(Users.c.name, Users.c.name),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects a nullable column alongside a non-nullable one in a primary key", () => {
			const { name, nullableSeed } = Users.c;

			expectToThrowDrizzlidbError(
				// @ts-expect-error - nullable columns should be rejected in primary keys
				() => IDX_BUILDER_INITIALIZERS.pk().on(name, nullableSeed),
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

		it("rejects duplicate column-likes in a composite index", () => {
			expectToThrowDrizzlidbError(
				() =>
					IDX_BUILDER_INITIALIZERS.idx().on(
						Users.c.name,
						Users.c.age,
						Users.c.name,
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects duplicate keyPath column-likes", () => {
			const kp = Users.c.meta.keyPath("foo");
			expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.idx().on(kp, kp),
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

	describe("builder semantics (gaps)", () => {
		it("alias index() produces identical results to idx()", () => {
			const viaIdx = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.name)
				["~build"]();
			const viaAlias = IDX_BUILDER_INITIALIZERS.index()
				.on(Users.c.name)
				["~build"]();

			expect(viaAlias).toStrictEqual(viaIdx);
		});

		it("alias unique() produces identical results to uniq()", () => {
			const viaUniq = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.name)
				["~build"]();
			const viaAlias = IDX_BUILDER_INITIALIZERS.unique()
				.on(Users.c.name)
				["~build"]();

			expect(viaAlias).toStrictEqual(viaUniq);
		});

		it("alias primaryKey() produces identical results to pk()", () => {
			const viaPk = IDX_BUILDER_INITIALIZERS.pk().on(Users.c.id)["~build"]();
			const viaAlias = IDX_BUILDER_INITIALIZERS.primaryKey()
				.on(Users.c.id)
				["~build"]();

			expect(viaAlias).toStrictEqual(viaPk);
		});

		it("on() replaces previously assigned column-likes", () => {
			let builder: ReturnType<typeof IDX_BUILDER_INITIALIZERS.idx> =
				IDX_BUILDER_INITIALIZERS.idx().on(Users.c.name);

			builder = builder.on(Users.c.age);

			const built = builder["~build"]();

			expect(built.columnLikes).toHaveLength(1);
			expect(built.columnLikes[0]).toBe(Users.c.age);
		});

		it("build() is idempotent", () => {
			const builder = IDX_BUILDER_INITIALIZERS.idx().on(Users.c.name);
			const first = builder["~build"]();
			const second = builder["~build"]();

			expect(second).toStrictEqual(first);
		});

		it("explicit empty-string name counts as named", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx("")
				.on(Users.c.name)
				["~build"]();

			expect(built.name).toBe(createIdxName(""));
			expect(built.didAutoName).toBeUndefined();
		});

		it("pk() standalone serial overload builds a single-column pkey", () => {
			const built = IDX_BUILDER_INITIALIZERS.pk().on(Users.c.id)["~build"]();

			expect(built).toStrictEqual({
				columnLikes: [Users.c.id],
				type: IdxBuilderTypeEnum.PK,
			});
		});

		it("pk() composite with serial at position 1+ does not throw", () => {
			const built = (() => {
				// @ts-expect-error — serial in composite is rejected type-level only at position 0
				return IDX_BUILDER_INITIALIZERS.pk()
					.on(Users.c.name, Users.c.id)
					["~build"]();
			})();

			expect(built.type).toBe(IdxBuilderTypeEnum.PK);
			expect(built.columnLikes).toHaveLength(2);
		});

		it("computed plain column reports 'not indexable' rather than the computed message", () => {
			const col = number()
				.computed((builder) => builder.map(() => 1))
				["~build"](mockTable, "c");
			const err = expectToThrowDrizzlidbError(
				// @ts-expect-error — computed columns are not indexable
				() => IDX_BUILDER_INITIALIZERS.idx().on(col),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			expect(err.message).toContain("not indexable");
		});

		it("computed column wrapped in keyPath() reaches the computed-specific rejection", () => {
			const col = array<string>()
				.computed((builder) => builder.map(() => ["x"]))
				["~build"](mockTable, "tags");
			const err = expectToThrowDrizzlidbError(
				() => IDX_BUILDER_INITIALIZERS.idx().on(col.keyPath("length")),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			expect(err.message).toContain("is computed");
		});

		it("duplicate secondary index names: last one wins silently", () => {
			const T = createTable(
				"DuplicateIdxName",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, index }) => [
					pk().on(id),
					index("dup_name").on(a),
					index("dup_name").on(b),
				],
			);

			const dupEntries = [
				...(T as unknown as { skMap: Map<string, unknown> }).skMap.keys(),
			].filter((k) => k === createIdxName("dup_name"));

			expect(dupEntries).toHaveLength(1);
		});

		it("missing PK is rejected", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error — at least one index builder is required
				() => createTable("NoPkTable", { a: number() }, () => []),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("two serial columns are rejected", () => {
			expectToThrowDrizzlidbError(
				() =>
					createTable(
						"TwoSerialTable",
						{ a: serial(), b: serial() },
						({ a }, { pk }) => [pk().on(a)],
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe("auto-name generation", () => {
		it("idx single column", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx().on(Users.c.name)["~build"]();

			expect(built.name).toBe(createIdxName("Users_name_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("idx composite", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.name, Users.c.age)
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_name_age_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("uniq single column", () => {
			const built = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.name)
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_name_unique_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("uniq composite", () => {
			const built = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.name, Users.c.age)
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_name_age_unique_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("multiEntry single array", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.on(Users.c.tags)
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_tags_multi_entry_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("idx keyPath column", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.meta.keyPath("foo"))
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_meta.foo_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("idx composite keyPaths", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.meta.keyPath("foo"), Users.c.meta.keyPath("bar.baz"))
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_meta.foo_meta.bar.baz_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("uniq keyPath column", () => {
			const built = IDX_BUILDER_INITIALIZERS.uniq()
				.on(Users.c.meta.keyPath("foo"))
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_meta.foo_unique_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("multiEntry keyPath column", () => {
			const built = IDX_BUILDER_INITIALIZERS.multiEntry()
				.on(Users.c.tags)
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_tags_multi_entry_idx"));
			expect(built.didAutoName).toBe(true);
		});

		it("idx mixed composite (column + keyPath)", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx()
				.on(Users.c.name, Users.c.meta.keyPath("foo"))
				["~build"]();

			expect(built.name).toBe(createIdxName("Users_name_meta.foo_idx"));
			expect(built.didAutoName).toBe(true);
		});
	});

	describe("index-name typing", () => {
		it("idx single column", () => {
			const T = createTable(
				"NameTable",
				{ id: serial(), name: string() },
				({ id, name }, { pk, index }) => [pk().on(id), index().on(name)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<"NameTable_name_idx">();
		});

		it("idx composite", () => {
			const T = createTable(
				"CompositeName",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, index }) => [pk().on(id), index().on(a, b)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<"CompositeName_a_b_idx">();
		});

		it("multiEntry explicit name", () => {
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

		it("explicit name kept verbatim", () => {
			const built = IDX_BUILDER_INITIALIZERS.idx("explicit_idx")
				.on(Users.c.name)
				["~build"]();

			expect(built).toMatchObject({ name: createIdxName("explicit_idx") });
		});

		it("uniq single column", () => {
			const T = createTable(
				"UniqueNameTable",
				{ email: string(), id: serial() },
				({ id, email }, { pk, unique }) => [pk().on(id), unique().on(email)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"UniqueNameTable_email_unique_idx">();
		});

		it("multiEntry single column", () => {
			const T = createTable(
				"MultiEntryNameTable",
				{ id: serial(), tags: array<string>() },
				({ id, tags }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry().on(tags),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"MultiEntryNameTable_tags_multi_entry_idx">();
		});

		it("multiEntry unique auto-name and typing", () => {
			const T = createTable(
				"UniqueMultiEntryTable",
				{ id: serial(), tags: array<string>() },
				({ id, tags }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry().on(tags).unique(),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"UniqueMultiEntryTable_tags_unique_multi_entry_idx">();
			expect([...T.skMap.keys()]).toContain(
				createIdxName("UniqueMultiEntryTable_tags_unique_multi_entry_idx"),
			);
		});

		it("unique() before on() retains unique typing and name", () => {
			const T = createTable(
				"UniqueBeforeOnTable",
				{ id: serial(), tags: array<string>() },
				({ id, tags }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry().unique().on(tags),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"UniqueBeforeOnTable_tags_unique_multi_entry_idx">();
		});

		it("two multiEntry indexes", () => {
			const T = createTable(
				"MultiCompositeName",
				{ categories: array<string>(), id: serial(), tags: array<string>() },
				({ id, tags, categories }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry().on(tags),
					multiEntry().on(categories),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<
				| "MultiCompositeName_tags_multi_entry_idx"
				| "MultiCompositeName_categories_multi_entry_idx"
			>();
		});

		it("two multiEntry distinct keys", () => {
			const T = createTable(
				"TwoMultiEntryTable",
				{ id: serial(), more: array<string>(), tags: array<string>() },
				({ id, tags, more }, { pk, multiEntry }) => [
					pk().on(id),
					multiEntry().on(tags),
					multiEntry().on(more),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<
				| "TwoMultiEntryTable_tags_multi_entry_idx"
				| "TwoMultiEntryTable_more_multi_entry_idx"
			>();
		});

		it("keyPath single column", () => {
			const T = createTable(
				"KeyPathNameTable",
				{ id: serial(), meta: json<UserMeta>() },
				({ id, meta }, { pk, index }) => [
					pk().on(id),
					index().on(meta.keyPath("foo")),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"KeyPathNameTable_meta.foo_idx">();
		});

		it("keyPath composite", () => {
			const T = createTable(
				"CompositeKeyPathTable",
				{ id: serial(), meta: json<UserMeta>() },
				({ id, meta }, { pk, index }) => [
					pk().on(id),
					index().on(meta.keyPath("foo"), meta.keyPath("bar.baz")),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"CompositeKeyPathTable_meta.foo_meta.bar.baz_idx">();
		});

		it("mixed composite (column + keyPath)", () => {
			const T = createTable(
				"MixedCompositeTable",
				{ id: serial(), meta: json<UserMeta>(), name: string() },
				({ id, name, meta }, { pk, index }) => [
					pk().on(id),
					index().on(name, meta.keyPath("foo")),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"MixedCompositeTable_name_meta.foo_idx">();
		});

		it("uniq keyPath single column", () => {
			const T = createTable(
				"UniqueKeyPathTable",
				{ id: serial(), meta: json<UserMeta>() },
				({ id, meta }, { pk, unique }) => [
					pk().on(id),
					unique().on(meta.keyPath("foo")),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"UniqueKeyPathTable_meta.foo_unique_idx">();
		});

		it("uniq composite", () => {
			const T = createTable(
				"CompositeUniqueTable",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, unique }) => [pk().on(id), unique().on(a, b)],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<
				keyof SkRecord
			>().toEqualTypeOf<"CompositeUniqueTable_a_b_unique_idx">();
		});

		it("multiple auto-named indexes produce correct literal keys in $inferSecondaryKeyRecord", () => {
			const T = createTable(
				"MultiIndexTable",
				{
					email: string(),
					id: serial(),
					name: string(),
					tags: array<string>(),
				},
				({ id, name, email, tags }, { pk, index, unique, multiEntry }) => [
					pk().on(id),
					index().on(name),
					unique().on(email),
					multiEntry().on(tags),
				],
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];
			expectTypeOf<keyof SkRecord>().toEqualTypeOf<
				| "MultiIndexTable_name_idx"
				| "MultiIndexTable_email_unique_idx"
				| `MultiIndexTable_tags_multi_entry_idx`
			>();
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
