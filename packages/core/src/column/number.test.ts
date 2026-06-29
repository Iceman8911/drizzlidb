// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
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
});
