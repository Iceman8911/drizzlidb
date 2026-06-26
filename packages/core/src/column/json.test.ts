import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import * as v from "valibot";
import z from "zod";
import { JsonColumnBuilder } from "./json";

describe(JsonColumnBuilder.name, () => {
	it("should add a type-level schema upon initialization", () => {
		type TestType = {
			a: number;
			b: string[];
		};

		const j = JsonColumnBuilder<TestType>();

		expectTypeOf<
			(typeof j)["~state"]["insertSurface"]["valueType"]
		>().toEqualTypeOf<TestType>();
		expectTypeOf<
			(typeof j)["~state"]["selectSurface"]["valueType"]
		>().toEqualTypeOf<TestType>();
		expectTypeOf<
			(typeof j)["~state"]["updateSurface"]["valueType"]
		>().toEqualTypeOf<TestType>();
	});

	it("should add a type-level schema and runtime validator from standard schema compliant validator libraries", () => {
		const ValibotSchema = v.object({
			bar: v.tuple([
				v.pipe(v.union([v.number(), v.string()]), v.toNumber()),
				v.string(),
			]),

			baz: v.object({
				fooBar: v.optional(v.bigint(), 5n),
			}),
			foo: v.number(),
		});
		type ValibotInput = v.InferInput<typeof ValibotSchema>;
		type ValibotOutput = v.InferOutput<typeof ValibotSchema>;

		const valibotSchemaBuilder = JsonColumnBuilder().schema(ValibotSchema);
		expect(valibotSchemaBuilder["~cfg"].validator).toBeDefined();
		expectTypeOf<
			(typeof valibotSchemaBuilder)["~state"]["insertSurface"]["valueType"]
		>().toEqualTypeOf<ValibotInput>();
		expectTypeOf<
			(typeof valibotSchemaBuilder)["~state"]["selectSurface"]["valueType"]
		>().toEqualTypeOf<ValibotOutput>();
		expectTypeOf<
			(typeof valibotSchemaBuilder)["~state"]["updateSurface"]["valueType"]
		>().toEqualTypeOf<ValibotInput>();

		const ZodSchema = z.object({
			bar: z.tuple([
				z.pipe(z.union([z.number(), z.string()]), z.coerce.number()),
				z.string(),
			]),

			baz: z.object({
				fooBar: z.bigint().optional().default(5n),
			}),
			foo: z.number(),
		});
		type ZodInput = z.input<typeof ZodSchema>;
		type ZodOutput = z.output<typeof ZodSchema>;

		const zodSchemaBuilder = JsonColumnBuilder().schema(ZodSchema);
		expect(zodSchemaBuilder["~cfg"].validator).toBeDefined();
		expectTypeOf<
			(typeof zodSchemaBuilder)["~state"]["insertSurface"]["valueType"]
		>().toEqualTypeOf<ZodInput>();
		expectTypeOf<
			(typeof zodSchemaBuilder)["~state"]["selectSurface"]["valueType"]
		>().toEqualTypeOf<ZodOutput>();
		expectTypeOf<
			(typeof zodSchemaBuilder)["~state"]["updateSurface"]["valueType"]
		>().toEqualTypeOf<ZodInput>();
	});

	it("should require key paths for json indexable objects", () => {
		type JsonIndexable = {
			user: {
				id: string;
				age: number;
			};
			flags: string[];
			meta: {
				region: string;
			};
		};
		type JsonIndexablePaths = GetIndexablePathsFromObject<JsonIndexable>;

		expectTypeOf<JsonIndexablePaths>().toEqualTypeOf<
			"user.id" | "user.age" | "flags" | "meta.region"
		>();

		const indexBuilder = JsonColumnBuilder<JsonIndexable>().index(
			{ path: "user.id", type: ColumnTypeEnum.String },
			{ path: "user.age", type: ColumnTypeEnum.Number },
			{ path: "flags", type: ColumnTypeEnum.String },
			{ path: "meta.region", type: ColumnTypeEnum.String },
		);

		expect(indexBuilder["~cfg"].idxs?.map((i) => i.path)).toEqual([
			"user.id",
			"user.age",
			"flags",
			"meta.region",
		]);
	});
});
