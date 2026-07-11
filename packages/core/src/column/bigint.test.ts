// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { bigint } from "./bigint";

describe(bigint.name, () => {
	it("should preserve the builder type", () => {
		const builder = bigint();

		type builder = (typeof builder)["~state"];

		expectTypeOf<
			builder["inputType"] & builder["outputType"]
		>().toEqualTypeOf<bigint>();
	});

	it("should allow generated bigint columns", () => {
		const onInsertBuilder = bigint().generated("insert");
		const alwaysBuilder = bigint().generated("always");

		const onInsertConfig = onInsertBuilder["~cfg"];
		const alwaysConfig = alwaysBuilder["~cfg"];
		const onInsertColumn = onInsertBuilder["~build"]("mock", "inserted_id");
		const alwaysColumn = alwaysBuilder["~build"]("mock", "updated_id");

		expect(onInsertConfig.defaultVal?.kind).toBe("cb");
		expect(onInsertConfig.updater).toBeUndefined();
		expect(!!onInsertConfig.isReadonly).toBeFalse();
		expect(onInsertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.defaultVal?.kind).toBe("cb");
		expect(alwaysConfig.updater?.kind).toBe("cb");
		expect(alwaysConfig.isReadonly).toBeTrue();
		expect(alwaysConfig.isGenerated).toBe("always");

		type onInsertColumn = typeof onInsertColumn;
		type alwaysColumn = typeof alwaysColumn;

		expectTypeOf<onInsertColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<onInsertColumn["$inferSelect"]>().toEqualTypeOf<{
			inserted_id: bigint;
		}>();
		expectTypeOf<onInsertColumn["$inferUpdate"]>().toEqualTypeOf<{
			inserted_id?: bigint;
		}>();

		expectTypeOf<alwaysColumn["$inferInsert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["$inferSelect"]>().toEqualTypeOf<{
			updated_id: bigint;
		}>();
		expectTypeOf<alwaysColumn["$inferUpdate"]>().toEqualTypeOf<{}>();
	});

	it("should produce correct bare column surface", () => {
		const col = bigint()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
	});

	describe("rejection", () => {
		it("should throw on multiple generated calls on the same builder", () => {
			const builder = bigint().generated();

			expectToThrowDrizzlidbError(() => {
				builder.generated();
			}, DrizzlidbErrorCodeEnum.InvalidSchema);
		});

		it("should throw when generated is called after default", () => {
			expectToThrowDrizzlidbError(
				() => bigint().default(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should throw when generated is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
