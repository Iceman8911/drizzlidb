import { describe, expect, expectTypeOf, it } from "bun:test";
import type { StorageAdapter } from "@repo/adapter/base";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { array, json, number, string } from "repo/column/index";
import { expectToThrowDrizzlidbError } from "repo/shared/test";
import { makeTableCompositeIdxMethods } from "repo/table/composite-index-callback";
import { createTable } from "repo/table/table";

const testAdapter = {
	capabilities: {
		autoIncrement: true,
		compoundIndexes: true,
		compoundKeys: true,
		indexes: true,
		multiTableTrxs: true,
		rangeScans: true,
		reverseScans: true,
		schema: true,
		streaming: true,
		trxs: true,
		uniqueIndexes: true,
		versioning: true,
	},
	close: async () => {},
	name: "test",
	schema: {
		createIndex: async () => {},
		createTable: async () => "" as never,
		deleteIndex: async () => {},
		deleteTable: async () => {},
		getTable: async () => "" as never,
		listIndexes: async () => [],
		listTables: async () => [],
	},
	// table: () => ({}) as never,
	trx: async <T>() =>
		({
			abort: async () => {
				throw new Error("Not implemented in test adapter");
			},
			mode: "readonly" as const,
			table: () => ({}) as never,
		}) as T,
	version: 1,
} satisfies StorageAdapter;

describe("Table-level composite indexes", () => {
	it("should reject incompatible combinations on the type level and at runtime", async () => {
		type UserMeta = { foo: string; bar: { baz: number } };

		const Users = createTable(
			"Bob",
			{
				age: number().validate((age) => age >= 0 && age <= 125),
				gender: string().enum("M", "F", "NB", "NA").default({ value: "NA" }),
				id: number().primary().autoIncrement(),
				meta: json<UserMeta>().nullable(),
				name: string(),
				seed: number().generated(),
				tags: array().of(String),
			},
			(columns, { index, multiEntry, path, primary, unique }) => {
				// Can't redeclare a new primary key constraint when one exists
				expectToThrowDrizzlidbError(() => {
					expectTypeOf(
						//@ts-expect-error For testing
						primary(columns.name, columns.id),
					).not.toBeFunction();
				}, DrizzlidbErrorCodeEnum.DuplicatePrimaryKey);

				// Can't use nullable colums with unique composites
				expectToThrowDrizzlidbError(() => {
					expectTypeOf(
						//@ts-expect-error For testing
						unique(columns.meta, columns.seed),
					).not.toBeFunction();
				}, DrizzlidbErrorCodeEnum.ConstraintNullabilityViolation);

				return [
					index("custom_name_age_idx", columns.name, columns.age),
					unique(columns.name, columns.seed),
					index(path(columns.meta, "bar.baz"), columns.age),
					multiEntry(columns.tags, columns.seed),
				];
			},
		);

		const testCompositeIdxMethodRecord = makeTableCompositeIdxMethods("");

		expect(
			testCompositeIdxMethodRecord.index(
				"custom_name_age_idx",
				Users.cols.name,
				Users.cols.age,
			),
		).toStrictEqual({
			columns: [
				{ column: Users.cols.name, type: "col" },
				{ column: Users.cols.age, type: "col" },
			],
			name: "custom_name_age_idx",
			type: "index",
		});

		expect(
			testCompositeIdxMethodRecord.index(
				"custom_name_age_idx",
				Users.cols.name,
				testCompositeIdxMethodRecord.path(Users.cols.meta, "foo"),
				testCompositeIdxMethodRecord.path(Users.cols.meta, "bar.baz"),
			),
		).toStrictEqual({
			columns: [
				{ column: Users.cols.name, type: "col" },
				{ column: Users.cols.meta, path: "foo", type: "path" },
				{ column: Users.cols.meta, path: "bar.baz", type: "path" },
			],
			name: "custom_name_age_idx",
			type: "index",
		});

		expect(
			testCompositeIdxMethodRecord.unique(Users.cols.name, Users.cols.seed),
		).toStrictEqual({
			columns: [
				{ column: Users.cols.name, type: "col" },
				{ column: Users.cols.seed, type: "col" },
			],
			name: `${Users.cols.name.name}_${Users.cols.seed.name}_unique_idx`,
			type: "unique",
		});

		expect(
			testCompositeIdxMethodRecord.multiEntry(Users.cols.tags, Users.cols.seed),
		).toStrictEqual({
			columns: [
				{ column: Users.cols.tags, type: "col" },
				{ column: Users.cols.seed, type: "col" },
			],
			name: `${Users.cols.tags.name}_${Users.cols.seed.name}_multi_idx`,
			type: "multi",
		});

		await Users["~init"](testAdapter);

		const OrderAndProducts = createTable(
			"orders-and-products",
			{
				orderId: string(),
				productId: string(),
			},
			(columns, { primary }) => {
				const primaryIdx = primary(columns.orderId, columns.productId);

				expect(primaryIdx).toStrictEqual({
					columns: [
						{ column: columns.orderId, type: "col" },
						{ column: columns.productId, type: "col" },
					],
					name: `${columns.orderId.name}_${columns.productId.name}_primary_idx`,
					type: "primary",
				});

				return [primaryIdx];
			},
		);

		await OrderAndProducts["~init"](testAdapter);
	});
});
