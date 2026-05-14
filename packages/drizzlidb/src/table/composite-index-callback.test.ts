import { describe, expect, expectTypeOf, it } from "bun:test";
import { json, number, string } from "../column";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import type { Adapter } from "../shared/types/adapter";
import { tableCompositeIdxMethodRecord } from "./composite-index-callback";
import { createTable } from "./table";

const testAdapter = {
	capabilities: {
		autoIncrement: true,
		compoundIndexes: true,
		compoundKeys: true,
		indexes: true,
		multiTableTransactions: true,
		rangeScans: true,
		reverseScans: true,
		schema: true,
		streaming: true,
		transactions: true,
		uniqueIndexes: true,
		versioning: true,
	},
	close: async () => {},
	name: "test",
	schema: {
		createIndex: async () => {},
		createTable: async () => {},
		deleteIndex: async () => {},
		deleteTable: async () => {},
		listIndexes: async () => [],
		listTables: async () => [],
	},
	table: () => ({}) as never,
	transaction: async <T>() =>
		({
			abort: async () => {
				throw new Error("Not implemented in test adapter");
			},
			mode: "readonly" as const,
			table: () => ({}) as never,
		}) as T,
	version: 1,
} satisfies Adapter;

describe("Table-level composite indexes", () => {
	it("should reject incompatible combinations on the type level and at runtime", async () => {
		type UserMeta = { foo: string; bar: { baz: number } };

		const Users = createTable(
			"Bob",
			{
				age: number().validate((age) => age >= 0 && age <= 125),
				gender: string().enum(["M", "F", "NB", "NA"]).default({ value: "NA" }),
				id: number().primary().autoIncrement(),
				meta: json<UserMeta>().nullable(),
				name: string(),
				seed: number().generated(),
			},
			(columns, { index, primary, unique }) => {
				// Can't redeclare a new primary key constraint when one exists
				expectToThrowDrizzlidbError(() => {
					expectTypeOf(
						//@ts-expect-error For testing
						primary(columns.name, columns.id),
					).not.toBeFunction();
				}, DrizzlidbErrorCodeEnum.SchemaInvalid);

				// Can't use nullable colums with unique composites
				expectToThrowDrizzlidbError(() => {
					expectTypeOf(
						//@ts-expect-error For testing
						unique(columns.meta, columns.seed),
					).not.toBeFunction();
				}, DrizzlidbErrorCodeEnum.SchemaInvalid);

				return [
					index("custom_name_age_idx", columns.name, columns.age),
					unique(columns.name, columns.seed),
				];
			},
		);

		expect(
			tableCompositeIdxMethodRecord.index(
				"custom_name_age_idx",
				Users.cols.name,
				Users.cols.age,
			),
		).toStrictEqual({
			columns: [Users.cols.name, Users.cols.age],
			name: "custom_name_age_idx",
			type: "index",
		});

		expect(
			tableCompositeIdxMethodRecord.unique(Users.cols.name, Users.cols.seed),
		).toStrictEqual({
			columns: [Users.cols.name, Users.cols.seed],
			name: `${Users.cols.name.name}_${Users.cols.seed.name}_unique_idx`,
			type: "unique",
		});

		await Users.init(testAdapter);

		const OrderAndProducts = createTable(
			"orders-and-products",
			{
				orderId: string(),
				productId: string(),
			},
			(columns, { primary }) => {
				const primaryIdx = primary(columns.orderId, columns.productId);

				expect(primaryIdx).toStrictEqual({
					columns: [columns.orderId, columns.productId],
					name: `${columns.orderId.name}_${columns.productId.name}_primary_idx`,
					type: "primary",
				});

				return [primaryIdx];
			},
		);

		await OrderAndProducts.init(testAdapter);
	});
});
