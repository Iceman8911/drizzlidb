import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import { date } from "./date";

describe(date.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = date().defaultNow();
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"]("mock", "created");
		type createdColumn = typeof createdColumn;

		expect(createdBuilder["~cfg"].defaultVal).toBeDefined();
		expectTypeOf<
			createdBuilder["inputType"] & createdBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<createdColumn["$inferInsert"]>().toEqualTypeOf<{
			created?: Date;
		}>();
		expectTypeOf<createdColumn["$inferSelect"]>().toEqualTypeOf<{
			created: Date;
		}>();
		expectTypeOf<createdColumn["$inferUpdate"]>().toEqualTypeOf<{
			created?: Date;
		}>();
	});

	it("should support chained `.updateNow()` builders and built columns", () => {
		const updatedBuilder = date().updateNow();
		type updatedBuilder = (typeof updatedBuilder)["~state"];
		const updatedColumn = updatedBuilder["~build"]("mock", "updated");
		type updatedColumn = typeof updatedColumn;

		expect(updatedBuilder["~cfg"].updater).toBeDefined();
		expectTypeOf<
			updatedBuilder["inputType"] & updatedBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<updatedColumn["$inferInsert"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["$inferSelect"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["$inferUpdate"]>().toEqualTypeOf<{
			updated?: Date;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = date()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Date }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Date }>();
	});

	describe("rejection: readonly after update", () => {
		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => date().update(new Date()).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});
