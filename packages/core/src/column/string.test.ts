import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { createTableMock } from "./shared/test";
import { string } from "./string";

describe(string.name, () => {
	it("should have `.enum()` should narrow type and add validator", () => {
		const strBuilder = string()
			.primary({ name: "status_primary_idx" })
			.enum("a", "b");
		type strBuilder = (typeof strBuilder)["~state"];
		const strColumn = strBuilder["~build"](createTableMock(), "status");
		type strColumn = typeof strColumn.$infer;

		expect(strBuilder["~cfg"].validators?.[0]).toBeFunction();
		expectTypeOf<strBuilder["inputType"]>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strBuilder["outputType"]>().toEqualTypeOf<"a" | "b">();
		expectTypeOf<strColumn["insert"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["select"]>().toEqualTypeOf<{
			status: "a" | "b";
		}>();
		expectTypeOf<strColumn["update"]>().toEqualTypeOf<{
			status?: "a" | "b";
		}>();
	});

	it("should allow generated string columns and preserve generated state", () => {
		const insert = string().enum("draft", "published").generated("insert");
		const always = string().enum("draft", "published").generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](createTableMock(), "inserted_status");
		const alwaysColumn = always["~build"](createTableMock(), "updated_status");
		type insertColumn = typeof insertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expect(insertConfig.defaultVal).toBeDefined();
		expect(insertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeDefined();
		expect(alwaysConfig.updater).toBeDefined();
		expect(alwaysConfig.isGenerated).toBe("always");

		expectTypeOf<insert["insertMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<always["updateMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<insertColumn["insert"]>().toEqualTypeOf<
			Record<never, never>
		>();
		expectTypeOf<insertColumn["select"]>().toEqualTypeOf<{
			inserted_status: "draft" | "published";
		}>();
		expectTypeOf<insertColumn["update"]>().toEqualTypeOf<{
			inserted_status?: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<
			Record<never, never>
		>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_status: "draft" | "published";
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<
			Record<never, never>
		>();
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
});
