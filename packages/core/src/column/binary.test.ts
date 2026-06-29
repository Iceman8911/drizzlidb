import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { binary } from "./binary";
import { createTableMock } from "./shared/test";

describe(binary.name, () => {
	it("should preserve chained binary types and built column surfaces", () => {
		const blobBuilder = binary(Blob).nullable();
		type blobBuilder = (typeof blobBuilder)["~state"];
		const blobColumn = blobBuilder["~build"](createTableMock(), "payload");
		type blobColumn = typeof blobColumn.$infer;

		expectTypeOf<
			blobBuilder["inputType"] & blobBuilder["outputType"]
		>().toEqualTypeOf<Blob>();
		expectTypeOf<blobColumn["insert"]>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<blobColumn["select"]>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<blobColumn["update"]>().toEqualTypeOf<{
			payload?: Blob | null;
		}>();

		const bufferBuilder = binary(ArrayBuffer).default(new ArrayBuffer(0));
		type bufferBuilder = (typeof bufferBuilder)["~state"];
		const bufferColumn = bufferBuilder["~build"](createTableMock(), "buffer");
		type bufferColumn = typeof bufferColumn.$infer;

		expectTypeOf<
			bufferBuilder["inputType"] & bufferBuilder["outputType"]
		>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<bufferColumn["insert"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();
		expectTypeOf<bufferColumn["select"]>().toEqualTypeOf<{
			buffer: ArrayBuffer;
		}>();
		expectTypeOf<bufferColumn["update"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();
	});

	it("should require key paths for blobs and files", () => {
		const blobBuilder = binary(Blob).index(
			{ path: "size", type: ColumnTypeEnum.Number },
			{ path: "type", type: ColumnTypeEnum.String },
		);
		expect(blobBuilder["~cfg"].idxs?.map((i) => i.path)).toEqual([
			"size",
			"type",
		]);

		const fileBuilder = binary(File).index(
			{ path: "size", type: ColumnTypeEnum.Number },
			{ path: "type", type: ColumnTypeEnum.String },
			{ path: "lastModified", type: ColumnTypeEnum.Number },
			{ path: "name", type: ColumnTypeEnum.String },
		);
		expect(fileBuilder["~cfg"].idxs?.map((i) => i.path)).toEqual([
			"size",
			"type",
			"lastModified",
			"name",
		]);
	});
});
