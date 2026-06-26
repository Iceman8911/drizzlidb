import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { BinaryColumnBuilder } from "./binary";
import { createTableMock } from "./shared/test";

describe(BinaryColumnBuilder.name, () => {
	it("should preserve chained binary types and built column surfaces", () => {
		const blobBuilder = BinaryColumnBuilder().type(Blob).nullable();
		type blobBuilder = (typeof blobBuilder)["~state"];
		const blobColumn = blobBuilder["~build"](createTableMock(), "payload");
		type blobColumn = typeof blobColumn.$infer;

		expectTypeOf<
			blobBuilder["insertSurface"]["valueType"] &
				blobBuilder["selectSurface"]["valueType"] &
				blobBuilder["updateSurface"]["valueType"]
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

		const bufferBuilder = BinaryColumnBuilder()
			.type(ArrayBuffer)
			.default(new ArrayBuffer(0));
		type bufferBuilder = (typeof bufferBuilder)["~state"];
		const bufferColumn = bufferBuilder["~build"](createTableMock(), "buffer");
		type bufferColumn = typeof bufferColumn.$infer;

		expectTypeOf<
			bufferBuilder["insertSurface"]["valueType"] &
				bufferBuilder["selectSurface"]["valueType"] &
				bufferBuilder["updateSurface"]["valueType"]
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
		const blobBuilder = BinaryColumnBuilder()
			.type(Blob)
			.index(
				{ path: "size", type: ColumnTypeEnum.Number },
				{ path: "type", type: ColumnTypeEnum.String },
			);
		expect(blobBuilder["~cfg"].idxs?.map((i) => i.path)).toEqual([
			"size",
			"type",
		]);

		const fileBuilder = BinaryColumnBuilder()
			.type(File)
			.index(
				{ path: "size", type: ColumnTypeEnum.Number },
				{ path: "type", type: ColumnTypeEnum.String },
				{ path: "lastModified", type: ColumnTypeEnum.Date },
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
