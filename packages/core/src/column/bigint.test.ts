// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { bigint } from "./bigint";
import { ColumnIndexTypeEnum } from "./shared/enum";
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
		const onInsertBuilder = bigint()
			.unique({ name: "inserted_id_unique_idx" })
			.generated("insert");
		const alwaysBuilder = bigint()
			.generated("always")
			.unique({ name: "updated_id_unique_idx" });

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

		type onInsertColumn = typeof onInsertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expectTypeOf<onInsertColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<onInsertColumn["select"]>().toEqualTypeOf<{
			inserted_id: bigint;
		}>();
		expectTypeOf<onInsertColumn["update"]>().toEqualTypeOf<{
			inserted_id?: bigint;
		}>();

		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_id: bigint;
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should reject multiple generated calls on the same builder", () => {
		const builder = bigint().unique().generated();

		expectToThrowDrizzlidbError(() => {
			builder.generated();
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});

	it("should produce correct bare column surface", () => {
		const col = bigint()["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: bigint }>();
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = bigint().nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: bigint | null;
			}>();
			expect(bigint().nullable()["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = bigint()
				.nullable()
				.default(0n)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: bigint | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: bigint | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = bigint().default(0n)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: 0n });
		});

		it("should produce correct insert type with callback form", () => {
			const col = bigint()
				.default(() => 0n)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = bigint().readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = bigint().update(0n)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: 0n });
		});

		it("should produce correct update type with callback form", () => {
			const col = bigint()
				.update(() => 0n)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: bigint }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = bigint()
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: bigint }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
			expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.Bigint);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = bigint()
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: bigint }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: bigint }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: bigint }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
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
