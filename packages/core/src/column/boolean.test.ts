// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { boolean } from "./boolean";
import { createTableMock } from "./shared/test";

describe(boolean.name, () => {
	it("should preserve nullable boolean chains and built column surfaces", () => {
		const flagBuilder = boolean().nullable().index({ name: "flag_idx" });
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].idxs?.[0]?.name).toBe("flag_idx");
		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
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
		const flagBuilder = boolean().default(true).readonly();
		type flagBuilder = (typeof flagBuilder)["~state"];
		const flagColumn = flagBuilder["~build"](createTableMock(), "flag");
		type flagColumn = typeof flagColumn.$infer;

		expect(flagBuilder["~cfg"].defaultVal).toStrictEqual({
			kind: "val",
			val: true,
		});
		expect(flagBuilder["~cfg"].isReadonly).toBe(true);
		expectTypeOf<
			flagBuilder["inputType"] & flagBuilder["outputType"]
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
