import { describe, expect, expectTypeOf, it } from "bun:test";
import * as v from "valibot";
import z from "zod";
import type { IndexedDbType } from "../shared/types/idb";
import { JsonColumnBuilder } from "./json";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";

describe(JsonColumnBuilder.name, () => {
	it("should add a type-level schema upon initialization", () => {
		type TestType = {
			a: number;
			b: string[];
		};

		const j = JsonColumnBuilder<"schema", TestType>();

		expectTypeOf<
			(typeof j)[ColumnBuilderHelper.State]["insertSurface"]["valueType"]
		>().toEqualTypeOf<TestType>();
		expectTypeOf<
			(typeof j)[ColumnBuilderHelper.State]["selectSurface"]["valueType"]
		>().toEqualTypeOf<TestType>();
		expectTypeOf<
			(typeof j)[ColumnBuilderHelper.State]["updateSurface"]["valueType"]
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
		expect(
			valibotSchemaBuilder[ColumnBuilderHelper.Config].validator,
		).toBeDefined();
		expectTypeOf<
			(typeof valibotSchemaBuilder)[ColumnBuilderHelper.State]["insertSurface"]["valueType"]
		>().toEqualTypeOf<ValibotInput>();
		expectTypeOf<
			(typeof valibotSchemaBuilder)[ColumnBuilderHelper.State]["selectSurface"]["valueType"]
		>().toEqualTypeOf<ValibotOutput>();
		expectTypeOf<
			(typeof valibotSchemaBuilder)[ColumnBuilderHelper.State]["updateSurface"]["valueType"]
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
		expect(
			zodSchemaBuilder[ColumnBuilderHelper.Config].validator,
		).toBeDefined();
		expectTypeOf<
			(typeof zodSchemaBuilder)[ColumnBuilderHelper.State]["insertSurface"]["valueType"]
		>().toEqualTypeOf<ZodInput>();
		expectTypeOf<
			(typeof zodSchemaBuilder)[ColumnBuilderHelper.State]["selectSurface"]["valueType"]
		>().toEqualTypeOf<ZodOutput>();
		expectTypeOf<
			(typeof zodSchemaBuilder)[ColumnBuilderHelper.State]["updateSurface"]["valueType"]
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
		type JsonIndexablePaths = IndexedDbType.GetIndexablePaths<JsonIndexable>;

		expectTypeOf<JsonIndexablePaths>().toEqualTypeOf<
			"user.id" | "user.age" | "flags" | "meta.region"
		>();

		const indexBuilder = JsonColumnBuilder<"payload", JsonIndexable>().index({
			paths: ["user.id", "user.age", "flags", "meta.region"],
		});

		expect(indexBuilder[ColumnBuilderHelper.Config].idxPaths).toEqual([
			"user.id",
			"user.age",
			"flags",
			"meta.region",
		]);
	});
});
