import { describe, expect, expectTypeOf, it } from "bun:test";
import * as v from "valibot";
import z from "zod";
import type {
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@/adapter/shared";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { JsonColumn, json } from "./json";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(json, () => {
	it("should add a type-level schema via generics", () => {
		type TestType = {
			a: number;
			b: string[];
		};

		const j = json<TestType>();
		type jState = (typeof j)["~state"];

		expectTypeOf<
			jState["inputType"] & jState["outputType"]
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

		const valibotSchemaBuilder = json(ValibotSchema);
		expect(valibotSchemaBuilder["~cfg"].validators?.[0]).toBeDefined();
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

		const zodSchemaBuilder = json(ZodSchema);
		expect(zodSchemaBuilder["~cfg"].validators?.[0]).toBeDefined();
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
		const col = json<{ a: number }>()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: { a: number };
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: { a: number };
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: { a: number };
		}>();
	});
});

describe(JsonColumn, () => {
	it("should reject an empty keypath at runtime", () => {
		const col = json<{ a: number }>()["~build"](mockTable, "data");

		expectToThrowDrizzlidbError(
			//@ts-expect-error — empty string is not a valid indexable path
			() => col.keyPath(""),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should return valid column with key path for nested object paths", () => {
		const col = json<{
			user: { id: string; age: number };
			meta: { region: string };
		}>()["~build"](mockTable, "data");
		const kpUser = col.keyPath("user.id");
		expect(kpUser.column).toBe(col);
		expect(kpUser.keyPath).toBe("user.id");

		const kpAge = col.keyPath("user.age");
		expect(kpAge.keyPath).toBe("user.age");

		const kpRegion = col.keyPath("meta.region");
		expect(kpRegion.keyPath).toBe("meta.region");

		//@ts-expect-error
		col.keyPath("invalid path");
	});

	it("should enforce type-safe key paths from object structure", () => {
		const col = json<{ a: number; b: string[] }>()["~build"](mockTable, "x");

		const kp1 = col.keyPath("a");
		expect(kp1.keyPath).toBe("a");

		const kp2 = col.keyPath("b");
		expect(kp2.keyPath).toBe("b");

		//@ts-expect-error
		col.keyPath("nonexistent");

		//@ts-expect-error
		col.keyPath("a.nested");
	});

	it("should preserve the concrete column and literal keyPath types", () => {
		const col = json<{
			user: { id: string; age: number };
			meta: { region: string };
		}>()["~build"](mockTable, "data");

		const kp = col.keyPath("user.id");
		expectTypeOf<typeof kp.column>().toExtend<typeof col>();
		expectTypeOf<typeof kp.keyPath>().toEqualTypeOf<"user.id">();

		const kpRegion = col.keyPath("meta.region");
		expectTypeOf<typeof kpRegion.column>().toExtend<typeof col>();
		expectTypeOf<typeof kpRegion.keyPath>().toEqualTypeOf<"meta.region">();
	});

	it("should have Json discriminant on built column", () => {
		const col = json()["~build"](mockTable, "data");
		expect(col["~type"]).toBe(ColumnTypeEnum.Json);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Json
		>();
	});
});
