// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { date } from "./date";
import { createTableMock } from "./shared/test";

describe(date.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = date().defaultNow().index({ name: "created_idx" });
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"](
			createTableMock(),
			"created",
		);
		type createdColumn = typeof createdColumn.$infer;

		expect(createdBuilder["~cfg"].defaultVal).toBeDefined();
		expect(createdBuilder["~cfg"].idxs?.[0]?.name).toBe("created_idx");
		expectTypeOf<
			createdBuilder["inputType"] & createdBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<createdColumn["insert"]>().toEqualTypeOf<{
			created?: Date;
		}>();
		expectTypeOf<createdColumn["select"]>().toEqualTypeOf<{
			created: Date;
		}>();
		expectTypeOf<createdColumn["update"]>().toEqualTypeOf<{
			created?: Date;
		}>();
	});

	it("should support chained `.updateNow()` builders and built columns", () => {
		const updatedBuilder = date().updateNow();
		type updatedBuilder = (typeof updatedBuilder)["~state"];
		const updatedColumn = updatedBuilder["~build"](
			createTableMock(),
			"updated",
		);
		type updatedColumn = typeof updatedColumn.$infer;

		expect(updatedBuilder["~cfg"].updater).toBeDefined();
		expectTypeOf<
			updatedBuilder["inputType"] & updatedBuilder["outputType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<updatedColumn["insert"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["select"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["update"]>().toEqualTypeOf<{
			updated?: Date;
		}>();
	});
});
