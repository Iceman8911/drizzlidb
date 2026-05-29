// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { BooleanColumnBuilder } from "repo/column/boolean";
import { createTableMock } from "repo/column/shared/test";

describe(BooleanColumnBuilder.name, () => {
	it("should preserve nullable boolean chains and built column surfaces", () => {
		const flagBuilder = BooleanColumnBuilder()
			.nullable()
			.index({ name: "flag_idx" });
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].indexName).toBe("flag_idx");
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
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].defaultVal).toBe(true);
		expect(flagBuilder["~cfg"].isReadonly).toBe(true);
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
