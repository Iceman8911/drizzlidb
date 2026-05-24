// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { BooleanColumnBuilder } from "./boolean";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
} from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";

describe(BooleanColumnBuilder.name, () => {
	it("should preserve nullable boolean chains and built column surfaces", () => {
		const flagBuilder = BooleanColumnBuilder()
			.nullable()
			.index({ name: "flag_idx" });
		type flagBuilder = (typeof flagBuilder)[ColumnBuilderHelper_State];
		const flagColumn = flagBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"flag",
		);
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder[ColumnBuilderHelper_Config].indexName).toBe("flag_idx");
		expectTypeOf<
			flagBuilder["insertSurface"]["valueType"] &
				flagBuilder["selectSurface"]["valueType"] &
				flagBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["insert"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["select"]>().toEqualTypeOf<{
			flag: boolean | null;
		}>();
		expectTypeOf<flagColumn["update"]>().toEqualTypeOf<{
			flag?: boolean | null;
		}>();
	});

	it("should preserve default and readonly boolean chains and built column surfaces", () => {
		const flagBuilder = BooleanColumnBuilder()
			.default({ value: true })
			.readonly();
		type flagBuilder = (typeof flagBuilder)[ColumnBuilderHelper_State];
		const flagColumn = flagBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"flag",
		);
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder[ColumnBuilderHelper_Config].defaultVal).toBe(true);
		expect(flagBuilder[ColumnBuilderHelper_Config].isReadonly).toBe(true);
		expectTypeOf<
			flagBuilder["insertSurface"]["valueType"] &
				flagBuilder["selectSurface"]["valueType"] &
				flagBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<flagColumn["insert"]>().toEqualTypeOf<{
			flag?: boolean;
		}>();
		expectTypeOf<flagColumn["select"]>().toEqualTypeOf<{
			flag: boolean;
		}>();
		expectTypeOf<flagColumn["update"]>().toEqualTypeOf<{}>();
	});
});
