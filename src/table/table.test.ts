import { describe, expectTypeOf, it } from "bun:test";
import { bigint, json, number, serial, string } from "./../column";
import { createTable } from "./table";

describe("Table", () => {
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
				.add((cols, adder) =>
					adder
						.column("fullName", string())
						.from(cols.name, cols.gender)
						.map((name, gender) =>
							gender === "F"
								? `Miss ${name}`
								: gender === "M"
									? `Mr ${name}`
									: name,
						)
						.build(),
				)
				.drop((cols) => [cols.meta, cols.name]),
		);
		type Users1 = typeof Users1.$infer;

		expectTypeOf<Users1["insert"]>().toEqualTypeOf<{
			age: number;
			fullName: string;
			gender?: "M" | "F" | "NB" | "NA";
			id?: number | undefined;
		}>();

		expectTypeOf<Users1["select"]>().toEqualTypeOf<{
			age: number;
			fullName: string;
			gender: "M" | "F" | "NB" | "NA";
			id: number;
			seed: number;
		}>();

		expectTypeOf<Users1["update"]>().toEqualTypeOf<{
			age?: number | undefined;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			id?: number | undefined;
			seed?: number | undefined;
			fullName?: string | undefined;
		}>();

		const Users2 = Users1.migrate((migrator) =>
			migrator
				.add((cols, adder) =>
					adder
						.column(
							"ageGroup",
							string().enum(
								"oldMan",
								"youngBoy",
								"oldWoman",
								"youngGirl",
								"oldPerson",
								"youngPerson",
							),
						)
						.from(cols.age, cols.gender)
						.map((age, gender) => {
							if (age >= 60) {
								if (gender === "M") return "oldMan";
								if (gender === "F") return "oldWoman";
								return "oldPerson";
							}

							if (gender === "M") return "youngBoy";
							if (gender === "F") return "youngGirl";
							return "youngPerson";
						})
						.build(),
				)
				.add((_cols, adder) =>
					adder
						.column("color", string().nullable())
						.from()
						.map(() => null)
						.build(),
				)
				.add((_cols, adder) =>
					adder.column("seed2", number().generated("always")).build(),
				)
				.add((_cols, adder) =>
					adder.column("ssn", number().nullable().default(null)).build(),
				)
				.index((cols, { index, unique }) => [
					index("users_v2_age_gender_idx", cols.age, cols.gender),
					unique(
						"users_v2_full_name_age_group_unique_idx",
						cols.fullName,
						cols.ageGroup,
					),
				]),
		);
		type Users2 = typeof Users2.$infer;

		expectTypeOf<Users2["insert"]>().toEqualTypeOf<{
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

		expectTypeOf<Users2["select"]>().toEqualTypeOf<{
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

		expectTypeOf<Users2["update"]>().toEqualTypeOf<{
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
			migrator.index((cols, { index, unique }) => [
				index("users_v3_id_seed_idx", cols.id, cols.seed),
				unique("users_v3_age_full_name_unique_idx", cols.age, cols.fullName),
			]),
		);
		type Users3 = typeof Users3.$infer;

		expectTypeOf<Users3["select"]>().toEqualTypeOf<Users2["select"]>();
		expectTypeOf<Users3["insert"]>().toEqualTypeOf<Users2["insert"]>();

		Users.migrate((migrator) =>
			migrator
				.add((_cols, adder) =>
					//@ts-expect-error Can't redeclare `name` since it already exists
					adder
						.column("name", string())
						.map(() => "")
						.build(),
				)
				.add((_cols, adder) =>
					//@ts-expect-error Columns that cannot be inserted to cannot use `.map()` or `.from()`
					adder
						.column("seed2", number().generated())
						.map(() => Math.random())
						.build(),
				)
				.add((_cols, adder) =>
					//@ts-expect-error Columns without a way of defaulting the initial value must have an intializer
					adder.column("favInteger", bigint()).build(),
				)
				.index((cols, { unique }) => [
					//@ts-expect-error Composite unique indexes cannot include nullable columns
					unique(cols.meta, cols.age),
				])
				//@ts-expect-error Can't remove columns that don't exist on the table
				.drop((_cols) => Users1.columns.fullName),
		);
	});

	it("should throw runtime errors for invalid configurations", () => {
		// TODO
	});
});
