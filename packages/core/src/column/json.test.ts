// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import type {
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import * as v from "valibot";
import z from "zod";
import { ColumnBuilder } from "./base";
import { json } from "./json";
import { createTableMock } from "./shared/test";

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

	it("should give the correct indexable paths for json objects", () => {
		type JsonIndexable = {
			user: {
				id: string;
				age: number;
			};
			flags: AdapterJsonValue;
			meta: {
				region: string;
			};
		};
		type JsonIndexablePaths = GetIndexablePathsFromObject<JsonIndexable>;

		expectTypeOf<JsonIndexablePaths>().toEqualTypeOf<
			"user.id" | "user.age" | "meta.region"
		>();
	});

	it("should produce correct bare column surface with generic", () => {
		const col = json<{ a: number }>()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: { a: number } }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: { a: number } }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: { a: number } }>();
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = json<{ a: number }>()
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x: { a: number } | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: { a: number } | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: { a: number } | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = json<{ a: number }>()
				.nullable()
				.default({ a: 1 })
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: { a: number } | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: { a: number } | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: { a: number } | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = json<{ a: number }>()
				.default({ a: 1 })
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: { a: number };
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: { a: number } }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: { a: number };
			}>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = json<{ a: number }>()
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: { a: number } }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: { a: number } }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = json<{ a: number }>()
				.update({ a: 2 })
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: { a: number } }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: { a: number } }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: { a: number };
			}>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});
});
