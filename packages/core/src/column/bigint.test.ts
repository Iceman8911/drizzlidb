// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { bigint } from "./bigint";
import { createTableMock } from "./shared/test";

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
		const onInsertColumn = onInsertBuilder["~build"](
			createTableMock(),
			"inserted_id",
		);
		const alwaysColumn = alwaysBuilder["~build"](
			createTableMock(),
			"updated_id",
		);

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

	it("should reject multiple generated calls on the same builder", () => {
		const builder = bigint().generated();

		expectToThrowDrizzlidbError(() => {
			builder.generated();
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});

	it("should produce correct bare column surface", () => {
		const col = bigint()["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Bigint);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = bigint().nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: bigint | null;
			}>();
			expect(bigint().nullable()["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = bigint()
				.nullable()
				.default(0n)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: bigint | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: bigint | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = bigint().default(0n)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: bigint }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: 0n });
		});

		it("should produce correct insert type with callback form", () => {
			const col = bigint()
				.default(() => 0n)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: bigint }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = bigint().readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = bigint().update(0n)["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: 0n });
		});

		it("should produce correct update type with callback form", () => {
			const col = bigint()
				.update(() => 0n)
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe("rejection: generated after default", () => {
		it("should throw when generated is called after default", () => {
			expectToThrowDrizzlidbError(
				() => bigint().default(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe("rejection: generated after update", () => {
		it("should throw when generated is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
