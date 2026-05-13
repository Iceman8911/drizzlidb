import { describe, expectTypeOf, it } from "bun:test";
import { json, number, string } from "../column";
import { createTable } from "./table";

describe("Table", () => {
	type UserMeta = { foo: string; bar: { baz: number } };

	const Users = createTable("Bob", {
		age: number().validate((age) => age >= 0 && age <= 125),
		gender: string().enum(["M", "F", "NB", "NA"]).default({ value: "NA" }),
		id: number().primary().autoIncrement(),
		meta: json<string, UserMeta>().nullable(),
		name: string(),
		seed: number().generated(),
	});

	it("should create tables with accurate type inference", () => {
		type Infer = typeof Users.$infer;

		expectTypeOf<Infer["insert"]>().toEqualTypeOf<{
			age: number;
			gender?: "M" | "F" | "NB" | "NA";
			name: string;
			id?: number | undefined;
			meta: UserMeta | null;
		}>();

		expectTypeOf<Infer["select"]>().toEqualTypeOf<{
			age: number;
			gender: "M" | "F" | "NB" | "NA";
			name: string;
			id: number;
			meta: UserMeta | null;
			seed: number;
		}>();

		expectTypeOf<Infer["update"]>().toEqualTypeOf<{
			age?: number | undefined;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			name?: string | undefined;
			id?: number | undefined;
			meta?: UserMeta | null | undefined;
			seed?: number | undefined;
		}>();
	});

	it("should properly type migrations", () => {
		const Users1 = Users.migrate((migrator, cols) =>
			migrator
				.add({
					column: string(),
					from: {
						deps: [cols.name, cols.gender] as const,
						map: (name, gender) =>
							gender === "F"
								? `Miss ${name}`
								: gender === "M"
									? `Mr ${name}`
									: name,
					},
					name: "fullName",
				})
				.drop(cols.meta, cols.name),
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

		const Users2 = Users1.migrate((migrator, cols) =>
			migrator
				.add({
					column: string().enum([
						"oldMan",
						"youngBoy",
						"oldWoman",
						"youngGirl",
						"oldPerson",
						"youngPerson",
					]),
					from: {
						deps: [cols.age, cols.gender] as const,
						map: (age, gender) => {
							if (age >= 60) {
								if (gender === "M") return "oldMan";
								if (gender === "F") return "oldWoman";
								return "oldPerson";
							}

							if (gender === "M") return "youngBoy";
							if (gender === "F") return "youngGirl";
							return "youngPerson";
						},
					},
					name: "ageGroup",
				})
				.add({
					column: string().nullable(),
					from: { map: () => null },
					name: "color",
				})
				.add({ column: number().generated("always"), name: "seed2" })
				.add({
					column: number().nullable().default({ value: null }),
					name: "ssn",
				}),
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

		Users.migrate((migrator, _cols) =>
			migrator
				//@ts-expect-error Can't redeclare `name` since it already exists
				.add({ column: string(), name: "name" })
				//@ts-expect-error Can't remove columns that don't exist on the table
				.drop(Users1.cols.fullName),
		);
	});
});
