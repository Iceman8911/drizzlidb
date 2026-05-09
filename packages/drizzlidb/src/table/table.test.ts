import { describe, expect, expectTypeOf, it } from "bun:test";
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

	it("should properly type composite indexes", () => {});
});
