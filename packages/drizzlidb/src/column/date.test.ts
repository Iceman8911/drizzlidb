// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DateColumnBuilder } from "./date";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
} from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";

describe(DateColumnBuilder.name, () => {
	it("should support chained `.defaultNow()` builders and built columns", () => {
		const createdBuilder = DateColumnBuilder()
			.defaultNow()
			.index({ name: "created_idx" });
		type createdBuilder = (typeof createdBuilder)[ColumnBuilderHelper_State];
		const createdColumn = createdBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"created",
		);
		type createdColumn = typeof createdColumn.$infer;

		expect(
			createdBuilder[ColumnBuilderHelper_Config].defaultVal,
		).toBeFunction();
		expect(createdBuilder[ColumnBuilderHelper_Config].indexName).toBe(
			"created_idx",
		);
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
		type updatedBuilder = (typeof updatedBuilder)[ColumnBuilderHelper_State];
		const updatedColumn = updatedBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"updated",
		);
		type updatedColumn = typeof updatedColumn.$infer;

		expect(updatedBuilder[ColumnBuilderHelper_Config].updater).toBeUndefined();
		expect(updatedBuilder[ColumnBuilderHelper_Config].isReadonly).toBe(true);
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
