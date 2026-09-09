// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { NumberColumn, number } from "./number";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(number, () => {
	it("should produce correct bare column surface", () => {
		const col = number()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: number;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: number;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: number;
		}>();
	});

	it("should have `.enum()` narrow type and enforce membership at runtime", () => {
		const numBuilder = number().enum(1, 2);
		type numBuilderState = (typeof numBuilder)["~state"];

		const numColumn = numBuilder["~build"](mockTable, "tier");
		type numColumn = typeof numColumn;

		expectTypeOf<
			numBuilderState["inputType"] & numBuilderState["outputType"]
		>().toEqualTypeOf<1 | 2>();
		expectTypeOf<InferColumnTypeAsObject<numColumn, "insert">>().toEqualTypeOf<{
			tier: 1 | 2;
		}>();

		expect(numColumn["~onInsert"](2)).toBe(2);
		expectToThrowDrizzlidbError(
			() => numColumn["~onInsert"](3),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should allow generated number columns and preserve generated state", () => {
		const insert = number().generated("insert");
		const always = number().generated("always");

		type insert = (typeof insert)["~state"];
		type always = (typeof always)["~state"];

		const insertConfig = insert["~cfg"];
		const alwaysConfig = always["~cfg"];
		const insertColumn = insert["~build"](mockTable, "inserted_id");
		const alwaysColumn = always["~build"](mockTable, "updated_id");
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
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "select">
		>().toEqualTypeOf<{
			inserted_id: number;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<insertColumn, "update">
		>().toEqualTypeOf<{
			inserted_id?: number;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "select">
		>().toEqualTypeOf<{
			updated_id: number;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "update">
		>().toEqualTypeOf<{}>();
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

	describe(NumberColumn.name, () => {
		it("accepts numbers (including Infinity per design)", () => {
			const col = number()["~build"](mockTable, "num");
			expect(col["~onInsert"](5)).toBe(5);
			expect(col["~onInsert"](Number.POSITIVE_INFINITY)).toBe(
				Number.POSITIVE_INFINITY,
			);
			expect(col["~onInsert"](Number.NEGATIVE_INFINITY)).toBe(
				Number.NEGATIVE_INFINITY,
			);
		});

		it("rejects NaN on insert", () => {
			expectToThrowDrizzlidbError(
				() => number()["~build"](mockTable, "num")["~onInsert"](Number.NaN),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("rejects NaN on update", () => {
			expectToThrowDrizzlidbError(
				() => number()["~build"](mockTable, "num")["~onUpdate"](Number.NaN),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("rejects non-numbers", () => {
			expectToThrowDrizzlidbError(
				() => number()["~build"](mockTable, "num")["~onInsert"]("5"),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("should have Number discriminant on built column", () => {
			const col = number()["~build"](mockTable, "num");
			expect(col["~type"]).toBe(ColumnTypeEnum.Number);
			expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
				typeof ColumnTypeEnum.Number
			>();
		});
	});
});
