// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { number } from "./number";
import { ColumnIndexTypeEnum } from "./shared/enum";
import { createTableMock } from "./shared/test";

describe(number.name, () => {
	it("should preserve the builder name and default number config", () => {
		const namedBuilder = number();

		const namedColumn = namedBuilder["~build"](createTableMock(), "count");

		expect(namedColumn.name).toBe("count");
		expect(!!namedBuilder["~cfg"].isAutoIncrementing).toBe(false);
		expectTypeOf<
			(typeof namedBuilder)["~state"]["inputType"] &
				(typeof namedBuilder)["~state"]["outputType"]
		>().toEqualTypeOf<number>();
	});

	it("should allow primary keys to auto increment", () => {
		const autoIncrementBuilder = number()
			.primary({ name: "id_primary_idx" })
			.autoIncrement();
		const config = autoIncrementBuilder["~cfg"];
		const autoIncrementColumn = autoIncrementBuilder["~build"](
			createTableMock(),
			"id",
		);
		type autoIncrementColumn = typeof autoIncrementColumn.$infer;

		expect(config.idxs?.[0]?.type === ColumnIndexTypeEnum.Primary).toBe(true);
		expect(config.isAutoIncrementing).toBe(true);
		expect(!!config.isNullable).toBe(false);
		expectTypeOf<autoIncrementColumn["insert"]>().toEqualTypeOf<{
			id?: number | undefined;
		}>();
		expectTypeOf<autoIncrementColumn["select"]>().toEqualTypeOf<{
			id: number;
		}>();
		expectTypeOf<autoIncrementColumn["update"]>().toEqualTypeOf<{
			id?: number;
		}>();
	});

	it("should allow generated number columns and preserve generated state", () => {
		const insert = number()
			.primary({ name: "inserted_id_primary_idx" })
			.generated("insert");
		const always = number()
			.primary({ name: "updated_id_primary_idx" })
			.generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](createTableMock(), "inserted_id");
		const alwaysColumn = always["~build"](createTableMock(), "updated_id");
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
		expectTypeOf<insertColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<insertColumn["select"]>().toEqualTypeOf<{
			inserted_id: number;
		}>();
		expectTypeOf<insertColumn["update"]>().toEqualTypeOf<{
			inserted_id?: number;
		}>();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_id: number;
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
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

	it("should reject autoIncrement for non-primary number columns", () => {
		const builder = number();

		expectToThrowDrizzlidbError(() => {
			builder.autoIncrement();
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});

	it("should reject multiple autoIncrement calls on the same builder", () => {
		const builder = number().primary();

		const first = builder.autoIncrement();

		expect(first["~cfg"].isAutoIncrementing).toBe(true);
		expectToThrowDrizzlidbError(() => {
			first.autoIncrement();
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});

	it("should produce correct bare column surface", () => {
		const col = number()["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: number }>();
		expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.Number);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = number().nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: number | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = number()
				.nullable()
				.default(42)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: number | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: number | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = number().default(42)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].defaultVal).toEqual({ kind: "val", val: 42 });
		});

		it("should produce correct insert type with callback form", () => {
			const col = number()
				.default(() => 42)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = number().readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = number().update(99)["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].updater).toEqual({ kind: "val", val: 99 });
		});

		it("should produce correct update type with callback form", () => {
			const col = number()
				.update(() => 99)
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: number }>();
			expect(col["~cfg"].updater?.kind).toBe("cb");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config without autoIncrement", () => {
			const col = number()
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: number }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = number()
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: number }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: number }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: number }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
		});
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => number().update(99).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
