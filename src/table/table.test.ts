import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { bigint, json, number, serial, string } from "./../column";
import {
	createIdxName,
	type IdxName,
	type SecondaryKeyBuilderResult,
} from "./index-builder";
import { createTable, Table } from "./table";

describe(Table, () => {
	type UserMeta = { foo: string; bar: { baz: number } };

	const Users = createTable(
		"Users",
		{
			age: number().validate((age) => age >= 0 && age <= 125),
			gender: string().enum("M", "F", "NB", "NA").default("NA"),
			id: serial(),
			meta: json<UserMeta>().nullable(),
			name: string(),
			seed: number().generated(),
		},
		({ seed, name, id, meta }, { index, unique, pk }) => [
			pk().on(id),
			index().on(name),
			unique().on(seed),
			index().on(meta.keyPath("foo"), meta.keyPath("bar.baz")),
		],
	);

	it("should give exact types for known skMap keys", () => {
		expectTypeOf(Users.skMap.get("Users_seed_unique_idx").name).toEqualTypeOf<
			IdxName<"Users_seed_unique_idx">
		>();

		expectTypeOf(Users.skMap.get("Users_name_idx").name).toEqualTypeOf<
			IdxName<"Users_name_idx">
		>();

		// composite index: 2 column-likes
		expectTypeOf(
			Users.skMap.get("Users_meta.foo_meta.bar.baz_idx").columnLikes.length,
		).toEqualTypeOf<2>();

		expectTypeOf(Users.skMap.has("Users_name_idx")).toEqualTypeOf<true>();
		expectTypeOf(Users.skMap.has("bogus")).toEqualTypeOf<boolean>();

		// unknown names fall back to the union | undefined, never `unknown`
		expectTypeOf(Users.skMap.get("")).toMatchTypeOf<
			SecondaryKeyBuilderResult | undefined
		>();
	});

	it("should create tables with accurate type inference", () => {
		type Infer = typeof Users;

		expectTypeOf<Infer["$inferInsert"]>().toEqualTypeOf<{
			age: number;
			gender?: "M" | "F" | "NB" | "NA";
			name: string;
			id?: number | undefined;
			meta: UserMeta | null;
		}>();

		expectTypeOf<Infer["$inferSelect"]>().toEqualTypeOf<{
			age: number;
			gender: "M" | "F" | "NB" | "NA";
			name: string;
			id: number;
			meta: UserMeta | null;
			seed: number;
		}>();

		expectTypeOf<Infer["$inferUpdate"]>().toEqualTypeOf<{
			age?: number | undefined;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			name?: string | undefined;
			id?: number | undefined;
			meta?: UserMeta | null | undefined;
			seed?: number | undefined;
		}>();
	});

	it("should properly type migrations", () => {
		const Users1 = Users.migrate((migrator) =>
			migrator
				.addColumn("fullName", string(), (row) =>
					row.gender === "F"
						? `Miss ${row.name}`
						: row.gender === "M"
							? `Mr ${row.name}`
							: row.name,
				)
				.dropColumn("meta", "name"),
		);

		expectTypeOf<(typeof Users1)["$inferInsert"]>().toEqualTypeOf<{
			age: number;
			fullName: string;
			gender?: "M" | "F" | "NB" | "NA";
			id?: number | undefined;
		}>();

		expectTypeOf<(typeof Users1)["$inferSelect"]>().toEqualTypeOf<{
			age: number;
			fullName: string;
			gender: "M" | "F" | "NB" | "NA";
			id: number;
			seed: number;
		}>();

		expectTypeOf<(typeof Users1)["$inferUpdate"]>().toEqualTypeOf<{
			age?: number | undefined;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			id?: number | undefined;
			seed?: number | undefined;
			fullName?: string | undefined;
		}>();

		const Users2 = Users1.migrate((migrator) =>
			migrator
				.addColumn(
					"ageGroup",
					string().enum(
						"oldMan",
						"youngBoy",
						"oldWoman",
						"youngGirl",
						"oldPerson",
						"youngPerson",
					),
					(row) => {
						if (row.age >= 60) {
							if (row.gender === "M") return "oldMan";
							if (row.gender === "F") return "oldWoman";
							return "oldPerson";
						}

						if (row.gender === "M") return "youngBoy";
						if (row.gender === "F") return "youngGirl";
						return "youngPerson";
					},
				)
				.addColumn("color", string().nullable(), null)
				.addColumn("seed2", number().generated("always"))
				.addColumn("ssn", number().nullable().default(null), null)
				.addIndex((cols, { index, unique }) => [
					index("users_v2_age_gender_idx").on(cols.age, cols.gender),
					unique("users_v2_full_name_age_group_unique_idx").on(
						cols.fullName,
						cols.ageGroup,
					),
				]),
		);

		expectTypeOf<(typeof Users2)["$inferInsert"]>().toEqualTypeOf<{
			age: number;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			id?: number | undefined;
			fullName: string;
			ageGroup:
				| "oldMan"
				| "youngBoy"
				| "oldWoman"
				| "youngGirl"
				| "oldPerson"
				| "youngPerson";
			color: string | null;
			ssn?: number | null;
		}>();

		expectTypeOf<(typeof Users2)["$inferSelect"]>().toEqualTypeOf<{
			age: number;
			ageGroup:
				| "oldMan"
				| "youngBoy"
				| "oldWoman"
				| "youngGirl"
				| "oldPerson"
				| "youngPerson";
			color: string | null;
			ssn: number | null;
			seed2: number;
			fullName: string;
			gender: "M" | "F" | "NB" | "NA";
			id: number;
			seed: number;
		}>();

		expectTypeOf<(typeof Users2)["$inferUpdate"]>().toEqualTypeOf<{
			age?: number | undefined;
			ageGroup?:
				| "oldMan"
				| "youngBoy"
				| "oldWoman"
				| "youngGirl"
				| "oldPerson"
				| "youngPerson";
			color?: string | null;
			ssn?: number | null;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			id?: number | undefined;
			seed?: number | undefined;
			fullName?: string | undefined;
		}>();

		const Users3 = Users2.migrate((migrator) =>
			migrator.addIndex((cols, { index, unique }) => [
				index("users_v3_id_seed_idx").on(cols.id, cols.seed),
				unique("users_v3_age_full_name_unique_idx").on(cols.age, cols.fullName),
			]),
		);

		expectTypeOf<(typeof Users3)["$inferSelect"]>().toEqualTypeOf<
			(typeof Users2)["$inferSelect"]
		>();
		expectTypeOf<(typeof Users3)["$inferInsert"]>().toEqualTypeOf<
			(typeof Users2)["$inferInsert"]
		>();

		// Negative: attempt invalid operations that should be type errors
		//@ts-expect-error Can't redeclare `name` since it already exists
		Users.migrate((migrator) => migrator.addColumn("name", string(), () => ""));
		Users.migrate((migrator) =>
			//@ts-expect-error Generated columns have no input shape, so a backfiller is rejected
			migrator.addColumn("seed2", number().generated(), () => Math.random()),
		);
		//@ts-expect-error Non-nullable columns without a default require an initializer
		Users.migrate((migrator) => migrator.addColumn("favInteger", bigint()));
		//@ts-expect-error Can't drop a column that doesn't exist on the table
		Users.migrate((migrator) => migrator.dropColumn("fullName"));
	});

	it("should throw runtime errors for invalid configurations", () => {
		// TODO
	});

	describe("migrate() secondary-key typing", () => {
		type SkKeysOf<T extends Table> = keyof T["$inferSecondaryKeyRecord"];

		it("addIndex in migrate() adds the index name to the resulting skMap type", () => {
			const T = Users.migrate((migrator) =>
				migrator.addIndex((cols, { index }) => [index().on(cols.age)]),
			);

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				| "Users_name_idx"
				| "Users_seed_unique_idx"
				| "Users_meta.foo_meta.bar.baz_idx"
				| "Users_age_idx"
			>();
		});

		it("dropIndex in migrate() removes the index name from the resulting skMap type", () => {
			const T = Users.migrate((migrator) =>
				migrator.dropIndex("Users_name_idx"),
			);

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				"Users_seed_unique_idx" | "Users_meta.foo_meta.bar.baz_idx"
			>();
		});

		it("renameColumn in migrate() keeps indexes but re-keys them to the new column name", () => {
			const T = Users.migrate((migrator) =>
				migrator.renameColumn("name", "fullName"),
			);

			type SkRecord = (typeof T)["$inferSecondaryKeyRecord"];

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				| "Users_name_idx"
				| "Users_seed_unique_idx"
				| "Users_meta.foo_meta.bar.baz_idx"
			>();
			expectTypeOf<
				SkRecord["Users_name_idx"]["columnLikes"][0]["name"]
			>().toEqualTypeOf<"fullName">();
		});

		it("dropColumn in migrate() removes indexes on the dropped column from the skMap type", () => {
			const T = Users.migrate((migrator) => migrator.dropColumn("name"));

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				"Users_seed_unique_idx" | "Users_meta.foo_meta.bar.baz_idx"
			>();
		});

		it("alterColumn in migrate() drops related indexes when the new column loses indexability", () => {
			const T = Users.migrate((migrator) =>
				migrator.alterColumn(
					"name",
					string().computed((b) => b.from().map(() => "x")),
				),
			);

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				"Users_seed_unique_idx" | "Users_meta.foo_meta.bar.baz_idx"
			>();
		});

		it("chaining addIndex then dropIndex nets out of the skMap type", () => {
			const T = Users.migrate((migrator) =>
				migrator
					.addIndex((cols, { index }) => [index().on(cols.age)])
					.dropIndex("Users_age_idx"),
			);

			expectTypeOf<SkKeysOf<typeof T>>().toEqualTypeOf<
				| "Users_name_idx"
				| "Users_seed_unique_idx"
				| "Users_meta.foo_meta.bar.baz_idx"
			>();
		});

		it("dropIndex of an unknown index name is a type error", () => {
			Users.migrate((migrator) =>
				// @ts-expect-error — "Users_nope_idx" is not a secondary key of the record
				migrator.dropIndex("Users_nope_idx"),
			);
		});

		it("addIndex overwriting an existing index name is a type error", () => {
			Users.migrate((migrator) =>
				// @ts-expect-error — "Users_name_idx" already exists in the record
				migrator.addIndex((cols, { index }) => [
					index("Users_name_idx").on(cols.age),
				]),
			);
		});

		it("computed columns forbid a backfiller in addColumn", () => {
			Users.migrate((migrator) =>
				migrator.addColumn(
					"derived",
					string().computed((b) => b.from().map(() => "x")),
					// @ts-expect-error — computed columns have no insert shape, so a backfiller is rejected
					() => "x",
				),
			);
		});
	});

	describe(Table.prototype.keysFor, () => {
		// For anything related to migrations, the `~init()` method must be called beforehand
		it("should return all indexes associated with a column-like", () => {
			expect(Users.keysFor("id")).toStrictEqual([Users.pk]);

			expect(Users.keysFor("name")).toStrictEqual([
				Users.skMap.get("Users_name_idx"),
			]);

			expect(Users.keysFor(Users.columns.meta.keyPath("foo"))).toStrictEqual([
				Users.skMap.get("Users_meta.foo_meta.bar.baz_idx"),
			]);
		});

		it("should return an empty array for column-likes without indexes", () => {
			expect(Users.keysFor(Users.columns.gender)).toBeEmpty();

			expect(Users.keysFor("meta")).toBeEmpty();
		});

		it("should return an empty array for non-existent column-likes", () => {
			expect(Users.keysFor("ghostly")).toBeEmpty();

			expect(Users.keysFor("non-existent")).toBeEmpty();
		});
	});

	it("should coerce to its name in string contexts", () => {
		expect(`${Users}`).toBe(Users.name);
		expect(Users.toString()).toBe(Users.name);
		expect(String(Users)).toBe(Users.name);
		// biome-ignore lint/style/useTemplate: <Testing purposes>
		expect(Users + "").toBe(Users.name);
	});

	it("should expose the same index keys and values at runtime", () => {
		const { skMap } = Users;

		expect(skMap.has("Users_name_idx")).toBe(true);
		expect(skMap.has("Users_seed_unique_idx")).toBe(true);
		expect(skMap.has("bogus")).toBe(false);

		expect(skMap.get("Users_name_idx")?.name).toBe(
			createIdxName("Users_name_idx"),
		);
		expect(skMap.get("Users_seed_unique_idx")?.name).toBe(
			createIdxName("Users_seed_unique_idx"),
		);

		const composite = skMap.get("Users_meta.foo_meta.bar.baz_idx");
		expect(composite?.columnLikes).toHaveLength(2);

		expect([...skMap.values()]).toContain(skMap.get("Users_name_idx"));
	});
});

describe("create-table type gates", () => {
	it("rejects a missing primary key", () => {
		const noPk = () =>
			createTable("NoPk", { a: number() }, ({ a }, { index }) => [
				index().on(a),
			]);

		expectToThrowDrizzlidbError(
			() => noPk(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("rejects more than one primary key", () => {
		const twoPks = () =>
			createTable(
				"TwoPks",
				{ a: number(), b: number() },
				({ a, b }, { pk }) => [pk().on(a), pk().on(b)],
			);

		expectToThrowDrizzlidbError(
			() => twoPks(),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);

		// @ts-expect-error — createTable('TwoPks') returns the branded error type, not a Table
		type _ = ReturnType<typeof twoPks>["columns"];
	});

	it("rejects duplicate secondary-key names (same variant)", () => {
		const dupSame = () =>
			createTable(
				"DupSame",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, unique }) => [
					pk().on(id),
					unique("dup").on(a),
					unique("dup").on(b),
				],
			);

		// @ts-expect-error — duplicate name `dup` returns the branded error type
		type _ = ReturnType<typeof dupSame>["columns"];
	});

	it("rejects duplicate secondary-key names (cross-variant)", () => {
		const dupCross = () =>
			createTable(
				"DupCross",
				{ a: string(), b: string(), id: serial() },
				({ id, a, b }, { pk, index, unique }) => [
					pk().on(id),
					index("dup").on(a),
					unique("dup").on(b),
				],
			);

		// @ts-expect-error — duplicate name `dup` returns the branded error type
		type _ = ReturnType<typeof dupCross>["columns"];
	});

	it("rejects an empty index-builder array", () => {
		expectToThrowDrizzlidbError(
			() =>
				createTable(
					"EmptyIdx",
					{ id: serial() },
					// @ts-expect-error — at least one index builder is required
					() => [],
				),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("rejects a non-index member in the returned array", () => {
		expect(() =>
			createTable(
				"NotIdx",
				{ a: string(), id: serial() },
				// @ts-expect-error — every callback member must be an index builder
				({ id, a }, { pk, index }) => [pk().on(id), index().on(a), "nope"],
			),
		).toThrow();
	});

	it("rejects pk().on() with no columns", () => {
		// Type-only: `.on()` needs at least one column.
		createTable("NoPkCol", { id: serial() }, (_, { pk }) => [
			// @ts-expect-error — pk needs at least one column
			pk().on(),
		]);
	});

	it("still accepts unique + index secondary keys with distinct names", () => {
		const T = createTable(
			"OkUniqueIdx",
			{ a: number(), b: number(), id: serial() },
			({ id, a, b }, { pk, unique }) => [
				pk().on(id),
				unique("my_name_idx").on(a),
				unique().on(b),
			],
		);

		// explicit name is kept verbatim
		expectTypeOf(T.skMap.get("my_name_idx").name).toEqualTypeOf<
			IdxName<"my_name_idx">
		>();
		// auto name follows the `${table}_${col}_unique_idx` template
		expectTypeOf(T.skMap.get("OkUniqueIdx_b_unique_idx").name).toEqualTypeOf<
			IdxName<"OkUniqueIdx_b_unique_idx">
		>();
	});
});
