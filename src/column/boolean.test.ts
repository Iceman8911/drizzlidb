import { describe, expectTypeOf, it } from "bun:test";
import { boolean } from "./boolean";

describe(boolean.name, () => {
	it("should produce correct bare column surface", () => {
		const col = boolean()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: boolean }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: boolean }>();
	});
});
