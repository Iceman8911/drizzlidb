// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { number } from "./number";

describe(number, () => {
	it("should produce correct bare column surface", () => {
		const col = number()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: number }>();
	});

	it("should allow generated number columns and preserve generated state", () => {
		const insert = number().generated("insert");
		const always = number().generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"]("mock", "inserted_id");
		const alwaysColumn = always["~build"]("mock", "updated_id");
		type insertColumn = typeof insertColumn;
		type alwaysColumn = typeof alwaysColumn;

		expect(insertConfig.defaultVal).toBeDefined();
		expect(insertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.isReadonly).toBe(true);
		expect(alwaysConfig.defaultVal).toBeDefined();
		expect(alwaysConfig.updater).toBeDefined();
		expect(alwaysConfig.isGenerated).toBe("always");

		expectTypeOf<insert["insertMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<always["updateMode"]>().toEqualTypeOf<"absent">();
		expectTypeOf<insertColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<insertColumn["$inferSelect"]>().toEqualTypeOf<{
			inserted_id: number;
		}>();
		expectTypeOf<insertColumn["$inferUpdate"]>().toEqualTypeOf<{
			inserted_id?: number;
		}>();
		expectTypeOf<alwaysColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_id: number;
		}>();
		expectTypeOf<alwaysColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	it("should reject generated after a default value", () => {
		expectToThrowDrizzlidbError(
			() => number().default(1).generated("insert"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("should type-level reject generated after an update value", () => {
		expectToThrowDrizzlidbError(
			() => number().update(1).generated("always"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});
});
