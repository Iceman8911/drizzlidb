import { describe, expect, expectTypeOf, it } from "bun:test";
import { json, number, string } from "../column";
import { DrizzlidbError } from "../shared/error";
import { createTable } from "./table";

describe("Table-level composite indexes", () => {
	it("should reject incompatible combinations on the type level and at runtime", async () => {
		type UserMeta = { foo: string; bar: { baz: number } };

		const Users = createTable(
			"Bob",
			{
				age: number().validate((age) => age >= 0 && age <= 125),
				gender: string().enum(["M", "F", "NB", "NA"]).default({ value: "NA" }),
				id: number().primary().autoIncrement(),
				meta: json<string, UserMeta>().nullable(),
				name: string(),
				seed: number().generated(),
			},
			(columns, compositeIdx) => {
				// Can't redeclare a new primary key constraint when one exists
				expect(() => {
					expectTypeOf(compositeIdx.primary).not.toBeFunction();

					//@ts-expect-error For testing
					compositeIdx.primary(columns.name, columns.id);
				}).toThrow(DrizzlidbError);

				// Can't use nullable colums with unique composites
				expect(() => {
					//@ts-expect-error For testing
					compositeIdx.unique(columns.meta, columns.seed);
				}).toThrow(DrizzlidbError);

				return [
					compositeIdx.index("custom-name-age-idx", columns.name, columns.age),
					compositeIdx.unique(columns.name, columns.seed),
				];
			},
		);

		await Users.init();

		const OrderAndProducts = createTable(
			"orders-and-products",
			{
				orderId: string(),
				productId: string(),
			},
			(columns, { primary }) => [primary(columns.orderId, columns.productId)],
		);
	});
});
