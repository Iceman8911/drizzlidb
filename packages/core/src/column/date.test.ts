// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DateColumnBuilder } from "repo/column/date";
import { createTableMock } from "repo/column/shared/test";

describe(DateColumnBuilder.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = DateColumnBuilder()
			.defaultNow()
			.index({ name: "created_idx" });
		type createdBuilder = (typeof createdBuilder)["~state"];
		const createdColumn = createdBuilder["~build"](
			createTableMock(),
			"created",
		);
		type createdColumn = typeof createdColumn.$infer;

		expect(createdBuilder["~cfg"].defaultVal).toBeFunction();
		expect(createdBuilder["~cfg"].indexName).toBe("created_idx");
		expectTypeOf<
			createdBuilder["insertSurface"]["valueType"] &
				createdBuilder["selectSurface"]["valueType"] &
				createdBuilder["updateSurface"]["valueType"]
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
		const updatedBuilder = DateColumnBuilder().updateNow().readonly();
		type updatedBuilder = (typeof updatedBuilder)["~state"];
		const updatedColumn = updatedBuilder["~build"](
			createTableMock(),
			"updated",
		);
		type updatedColumn = typeof updatedColumn.$infer;

		expect(updatedBuilder["~cfg"].updater).toBeUndefined();
		expect(updatedBuilder["~cfg"].isReadonly).toBe(true);
		expectTypeOf<
			updatedBuilder["insertSurface"]["valueType"] &
				updatedBuilder["selectSurface"]["valueType"] &
				updatedBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<updatedColumn["insert"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["select"]>().toEqualTypeOf<{
			updated: Date;
		}>();
		expectTypeOf<updatedColumn["update"]>().toEqualTypeOf<{}>();
	});
});
