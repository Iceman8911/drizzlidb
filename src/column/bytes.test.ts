import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { BytesColumn, bytes } from "./bytes";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

describe(bytes.name, () => {
	it("should preserve typed array and buffer types through builder → column", () => {
		const uint8Builder = bytes<Uint8Array>().nullable();
		type uint8Builder = (typeof uint8Builder)["~state"];
		const uint8Col = uint8Builder["~build"]("mock", "payload");
		type uint8Col = typeof uint8Col;

		expectTypeOf<uint8Builder["inputType"]>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<uint8Builder["outputType"]>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<InferColumnTypeAsObject<uint8Col, "insert">>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<InferColumnTypeAsObject<uint8Col, "select">>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<InferColumnTypeAsObject<uint8Col, "update">>().toEqualTypeOf<{
			payload?: Uint8Array | null;
		}>();

		const bufferBuilder = bytes<ArrayBuffer>().default(new ArrayBuffer(0));
		type bufferBuilder = (typeof bufferBuilder)["~state"];
		const bufferCol = bufferBuilder["~build"]("mock", "buffer");
		type bufferCol = typeof bufferCol;

		expectTypeOf<bufferBuilder["inputType"]>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<bufferBuilder["outputType"]>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<InferColumnTypeAsObject<bufferCol, "insert">>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();
		expectTypeOf<InferColumnTypeAsObject<bufferCol, "select">>().toEqualTypeOf<{
			buffer: ArrayBuffer;
		}>();
		expectTypeOf<InferColumnTypeAsObject<bufferCol, "update">>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();

		const dvBuilder = bytes<DataView>().nullable();
		type dvBuilder = (typeof dvBuilder)["~state"];
		const dvCol = dvBuilder["~build"]("mock", "view");
		type dvCol = typeof dvCol;

		expectTypeOf<dvBuilder["inputType"]>().toEqualTypeOf<DataView>();
		expectTypeOf<dvBuilder["outputType"]>().toEqualTypeOf<DataView>();
		expectTypeOf<InferColumnTypeAsObject<dvCol, "insert">>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<InferColumnTypeAsObject<dvCol, "select">>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<InferColumnTypeAsObject<dvCol, "update">>().toEqualTypeOf<{
			view?: DataView | null;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = bytes<Uint8Array>()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: Uint8Array;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: Uint8Array;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: Uint8Array;
		}>();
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

describe(`${BytesColumn.name} ~check`, () => {
	it("accepts ArrayBuffer, DataView, and TypedArray", () => {
		const col = bytes()["~build"]("mock", "raw");
		const buf = new ArrayBuffer(4);
		const view = new DataView(buf);
		const u8 = new Uint8Array([1, 2, 3]);
		expect(col["~onInsert"](buf)).toBe(buf);
		expect(col["~onInsert"](view)).toBe(view);
		expect(col["~onInsert"](u8)).toBe(u8);
	});

	it("rejects non-bytes with the type tag", () => {
		const err = expectToThrowDrizzlidbError(
			() => bytes()["~build"]("mock", "raw")["~onInsert"]("foo"),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
		expect(err.message).toContain("String");
	});

	it("should have Bytes discriminant on built column", () => {
		const col = bytes()["~build"]("mock", "raw");
		expect(col["~type"]).toBe(ColumnTypeEnum.Bytes);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Bytes
		>();
	});
});
