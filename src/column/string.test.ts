// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { getValueTypeName } from "@/shared/util";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";
import { StringColumn, string } from "./string";

const mockTable = createMockTableReference();

describe(string.name, () => {
	it("should have `.enum()` narrow type and add validator", () => {
		const strBuilder = string().enum("a", "b");
		type strBuilderState = (typeof strBuilder)["~state"];

		const strColumn = strBuilder["~build"](mockTable, "status");
		type strColumn = typeof strColumn;

		expect(strBuilder["~cfg"].validators?.[0]).toBeFunction();
		expectTypeOf<
			strBuilderState["inputType"] & strBuilderState["outputType"]
		>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<InferColumnTypeAsObject<strColumn, "insert">>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<InferColumnTypeAsObject<strColumn, "select">>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<InferColumnTypeAsObject<strColumn, "update">>().toEqualTypeOf<{
			status?: "a" | "b";
		}>();
	});

	it("should reject values outside the enum at runtime", () => {
		const col = string().enum("a", "b")["~build"](mockTable, "status");

		expect(col["~onInsert"]("a")).toBe("a");
		expectToThrowDrizzlidbError(
			() => col["~onInsert"]("c"),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should reject calling `.enum()` multiple times", () => {
		expectToThrowDrizzlidbError(
			() => string().enum("a", "b").enum("a"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should type-level reject enum values outside the column's input type", () => {
		string().enum(
			// @ts-expect-error — numbers aren't assignable to a string column's input type
			1,
		);
	});

	it("should allow generated string columns and preserve generated state", () => {
		const insert = string().enum("draft", "published").generated("insert");
		const always = string().enum("draft", "published").generated("always");

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](mockTable, "inserted_status");
		type insertColumn = typeof insertColumn;
		const alwaysColumn = always["~build"](mockTable, "updated_status");
		type alwaysColumn = typeof alwaysColumn;

		expect(insertConfig.defaultVal).toBeDefined();
		expect(insertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeDefined();
		expect(alwaysConfig.updater).toBeDefined();
		expect(alwaysConfig.isGenerated).toBe("always");

		expectTypeOf<
			insertColumn["~state"]["insertMode"]
		>().toEqualTypeOf<"absent">();
		expectTypeOf<
			alwaysColumn["~state"]["updateMode"]
		>().toEqualTypeOf<"absent">();
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "select">
		>().toEqualTypeOf<{
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "update">
		>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "select">
		>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "update">
		>().toEqualTypeOf<{}>();
	});

	it("should type-level reject generated after a default value", () => {
		expectToThrowDrizzlidbError(
			() => string().default("1").generated("insert"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(
			() => string().update("1").generated("always"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should produce correct bare column surface", () => {
		const col = string()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: string;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: string;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: string;
		}>();
	});
	describe(StringColumn.name, () => {
		it("accepts strings", () => {
			expect(string()["~build"](mockTable, "str")["~onInsert"]("hello")).toBe(
				"hello",
			);
		});

		it("rejects non-strings with the typeof tag in the message", () => {
			const err = expectToThrowDrizzlidbError(
				() => string()["~build"](mockTable, "str")["~onInsert"](42),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
			expect(err.message).toContain(getValueTypeName(42));
		});

		it("should have String discriminant on built column", () => {
			const col = string()["~build"](mockTable, "str");
			expect(col["~type"]).toBe(ColumnTypeEnum.String);
			expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
				typeof ColumnTypeEnum.String
			>();
		});

		it("should return valid column with key path for length", () => {
			const col = string()["~build"](mockTable, "x");
			const kp = col.keyPath("length");

			expect(kp.column).toBe(col);
			expect(kp.keyPath).toBe("length");
		});

		it("should preserve the concrete column and literal keyPath types", () => {
			const col = string()["~build"](mockTable, "x");

			const kp = col.keyPath("length");
			expectTypeOf<typeof kp.column>().toEqualTypeOf<typeof col>();
			expectTypeOf<typeof kp.keyPath>().toEqualTypeOf<"length">();

			//@ts-expect-error
			col.keyPath("unknown key path");
		});
	});
});
