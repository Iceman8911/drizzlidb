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
		const Users1 = Users.migrate((cols) => ({
			add: {
				fullName: {
					column: string(),
					from: { deps: [cols.name], map: (name) => name },
				},
			},
			drop: [cols.meta, cols.name],
		}));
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

		const Users2 = Users1.migrate((cols) => ({
			add: {
				ageGroup: {
					column: string().enum([
						"oldMan",
						"youngBoy",
						"oldWoman",
						"youngGirl",
						"oldPerson",
						"youngPerson",
					]),
					from: {
						deps: [cols.age, cols.gender],
						map: (age, gender) => {
							switch (gender) {
							}
						},
					},
				},
				color: { column: string() },
				seed2: {
					column: number().generated("always"),
				},
				ssn: {
					column: number().nullable(),
				},
			},
		}));
		type Users2 = typeof Users2.$infer;

		expectTypeOf<Users2["insert"]>().toEqualTypeOf<{
			age: number;
			ageGroup:
				| "oldMan"
				| "youngBoy"
				| "oldWoman"
				| "youngGirl"
				| "oldPerson"
				| "youngPerson";
			color: string;
			ssn: string | null;
			fullName: string;
			gender?: "M" | "F" | "NB" | "NA";
			id?: number | undefined;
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
			color: string;
			ssn: string | null;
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
			color?: string;
			ssn?: string | null;
			gender?: "M" | "F" | "NB" | "NA" | undefined;
			id?: number | undefined;
			seed?: number | undefined;
			fullName?: string | undefined;
		}>();

		Users.migrate((cols) => ({
			add: {
				//@ts-expect-error Can't redeclare `name` since it already exists
				name: { column: string() },
			},
			drop: [
				cols.meta,
				//@ts-expect-error Can't remove columns that don't exist on the table
				Users1.cols.fullName,
			],
		}));
	});
});
