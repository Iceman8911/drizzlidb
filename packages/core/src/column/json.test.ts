import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import * as v from "valibot";
import z from "zod";
import { json } from "./json";

describe(json.name, () => {
	it("should add a type-level schema upon initialization", () => {
		type TestType = {
			a: number;
			b: string[];
		};

		const j = json<TestType>();

		expectTypeOf<(typeof j)["~state"]["inputType"]>().toEqualTypeOf<TestType>();
		expectTypeOf<
			(typeof j)["~state"]["outputType"]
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

		const valibotSchemaBuilder = json().schema(ValibotSchema);
		expect(valibotSchemaBuilder["~cfg"].validators).toBeDefined();
		expectTypeOf<
			(typeof valibotSchemaBuilder)["~state"]["inputType"]
		>().toEqualTypeOf<ValibotInput>();
		expectTypeOf<
			(typeof valibotSchemaBuilder)["~state"]["outputType"]
		>().toEqualTypeOf<ValibotOutput>();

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

		const zodSchemaBuilder = json().schema(ZodSchema);
		expect(zodSchemaBuilder["~cfg"].validators).toBeDefined();
		expectTypeOf<
			(typeof zodSchemaBuilder)["~state"]["inputType"]
		>().toEqualTypeOf<ZodInput>();
		expectTypeOf<
			(typeof zodSchemaBuilder)["~state"]["outputType"]
		>().toEqualTypeOf<ZodOutput>();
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

		const indexBuilder = json<JsonIndexable>().index(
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
