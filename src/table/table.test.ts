import { describe, expect, expectTypeOf, it } from "bun:test";
import { bigint, json, number, serial, string } from "./../column";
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

	it("should coerce to its name in string contexts", () => {
		expect(`${Users}`).toBe(Users.name);
		expect(Users.toString()).toBe(Users.name);
		expect(String(Users)).toBe(Users.name);
		// biome-ignore lint/style/useTemplate: <Testing purposes>
		expect(Users + "").toBe(Users.name);
	});
});
