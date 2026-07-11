// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { string } from "./string";

describe(string.name, () => {
	it("should have `.enum()` narrow type and add validator", () => {
		const strBuilder = string().enum("a", "b");
		type strBuilderState = (typeof strBuilder)["~state"];

		const strColumn = strBuilder["~build"]("mock", "status");
		type strColumn = typeof strColumn;

		expect(strBuilder["~cfg"].validators?.[0]).toBeFunction();
		expectTypeOf<
			strBuilderState["inputType"] & strBuilderState["outputType"]
		>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strColumn["$inferInsert"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["$inferSelect"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["$inferUpdate"]>().toEqualTypeOf<{
			status?: "a" | "b";
		}>();
	});

	it("should allow generated string columns and preserve generated state", () => {
		const insert = string().enum("draft", "published").generated("insert");
		const always = string().enum("draft", "published").generated("always");

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"]("mock", "inserted_status");
		type insertColumn = typeof insertColumn;
		const alwaysColumn = always["~build"]("mock", "updated_status");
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
		expectTypeOf<insertColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<insertColumn["$inferSelect"]>().toEqualTypeOf<{
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<insertColumn["$inferUpdate"]>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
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
		const col = string()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: string }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: string }>();
	});
});
