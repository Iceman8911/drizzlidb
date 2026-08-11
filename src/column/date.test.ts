import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { DateColumn, date } from "./date";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(date.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = date().defaultNow();
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"](mockTable, "created");
		type createdColumn = typeof createdColumn;

		expect(createdBuilder["~cfg"].defaultVal).toBeDefined();
		expectTypeOf<
			createdBuilder["inputType"] & createdBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<
			InferColumnTypeAsObject<createdColumn, "insert">
		>().toEqualTypeOf<{
			created?: Date;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<createdColumn, "select">
		>().toEqualTypeOf<{
			created: Date;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<createdColumn, "update">
		>().toEqualTypeOf<{
			created?: Date;
		}>();
	});

	it("should support chained `.updateNow()` builders and built columns", () => {
		const updatedBuilder = date().updateNow();
		type updatedBuilder = (typeof updatedBuilder)["~state"];
		const updatedColumn = updatedBuilder["~build"](mockTable, "updated");
		type updatedColumn = typeof updatedColumn;

		expect(updatedBuilder["~cfg"].updater).toBeDefined();
		expectTypeOf<
			updatedBuilder["inputType"] & updatedBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<
			InferColumnTypeAsObject<updatedColumn, "insert">
		>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<updatedColumn, "select">
		>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<updatedColumn, "update">
		>().toEqualTypeOf<{
			updated?: Date;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = date()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: Date;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: Date;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: Date;
		}>();
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => date().update(new Date()).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe(DateColumn.name, () => {
		it("accepts valid Date instances", () => {
			const d = new Date("2024-01-01");
			expect(date()["~build"](mockTable, "at")["~onInsert"](d)).toBe(d);
		});

		it("rejects non-Date values", () => {
			expectToThrowDrizzlidbError(
				() => date()["~build"](mockTable, "at")["~onInsert"]("2024-01-01"),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("rejects Invalid Date even though it's a Date instance", () => {
			expectToThrowDrizzlidbError(
				() =>
					date()
						["~build"](mockTable, "at")
						["~onInsert"](new Date("not-a-date")),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("should have Date discriminant on built column", () => {
			const col = date()["~build"](mockTable, "at");
			expect(col["~type"]).toBe(ColumnTypeEnum.Date);
			expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
				typeof ColumnTypeEnum.Date
			>();
		});
	});
});
