import { describe, expect, expectTypeOf, it } from "bun:test";
import { BytesColumn, bytes } from "./bytes";

describe(bytes.name, () => {
	it("should preserve typed array and buffer types through builder → column", () => {
		const uint8Builder = bytes<Uint8Array>().nullable();
		type uint8Builder = (typeof uint8Builder)["~state"];
		const uint8Col = uint8Builder["~build"]("mock", "payload");
		type uint8Col = typeof uint8Col;

		expectTypeOf<uint8Builder["inputType"]>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<uint8Builder["outputType"]>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<uint8Col["$inferInsert"]>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<uint8Col["$inferSelect"]>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<uint8Col["$inferUpdate"]>().toEqualTypeOf<{
			payload?: Uint8Array | null;
		}>();

		const bufferBuilder = bytes<ArrayBuffer>().default(new ArrayBuffer(0));
		type bufferBuilder = (typeof bufferBuilder)["~state"];
		const bufferCol = bufferBuilder["~build"]("mock", "buffer");
		type bufferCol = typeof bufferCol;

		expectTypeOf<bufferBuilder["inputType"]>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<bufferBuilder["outputType"]>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<bufferCol["$inferInsert"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();
		expectTypeOf<bufferCol["$inferSelect"]>().toEqualTypeOf<{
			buffer: ArrayBuffer;
		}>();
		expectTypeOf<bufferCol["$inferUpdate"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();

		const dvBuilder = bytes<DataView>().nullable();
		type dvBuilder = (typeof dvBuilder)["~state"];
		const dvCol = dvBuilder["~build"]("mock", "view");
		type dvCol = typeof dvCol;

		expectTypeOf<dvBuilder["inputType"]>().toEqualTypeOf<DataView>();
		expectTypeOf<dvBuilder["outputType"]>().toEqualTypeOf<DataView>();
		expectTypeOf<dvCol["$inferInsert"]>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<dvCol["$inferSelect"]>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<dvCol["$inferUpdate"]>().toEqualTypeOf<{
			view?: DataView | null;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = bytes<Uint8Array>()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Uint8Array }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Uint8Array }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Uint8Array }>();
	});
});

describe(BytesColumn.name, () => {
	it("should return valid column with key path for length", () => {
		const col = bytes<Uint8Array>()["~build"]("table", "x");
		const kp = col.keyPath("length");

		expect(kp.column).toBe(col);
		expect(kp.keyPath).toBe("length");
	});
});
