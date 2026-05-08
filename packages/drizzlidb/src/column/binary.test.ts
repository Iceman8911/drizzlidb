import { describe, expect, expectTypeOf, it } from "bun:test";
import { BinaryColumnBuilder } from "./binary";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";

describe(BinaryColumnBuilder.name, () => {
	it("should preserve chained binary types and built column surfaces", () => {
		const blobBuilder = BinaryColumnBuilder("payload").type(Blob).nullable();
		type blobBuilder = (typeof blobBuilder)[ColumnBuilderHelper.State];
		const blobColumn = blobBuilder[ColumnBuilderHelper.Build]("payload");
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

		const bufferBuilder = BinaryColumnBuilder("buffer")
			.type(ArrayBuffer)
			.default({ value: new ArrayBuffer(0) });
		type bufferBuilder = (typeof bufferBuilder)[ColumnBuilderHelper.State];
		const bufferColumn = bufferBuilder[ColumnBuilderHelper.Build]("buffer");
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
			.index({
				paths: ["size", "type"],
			});
		expect(blobBuilder[ColumnBuilderHelper.Config].idxPaths).toEqual([
			"size",
			"type",
		]);

		const fileBuilder = BinaryColumnBuilder()
			.type(File)
			.index({
				paths: ["size", "type", "lastModified", "webkitRelativePath", "name"],
			});
		expect(fileBuilder[ColumnBuilderHelper.Config].idxPaths).toEqual([
			"size",
			"type",
			"lastModified",
			"webkitRelativePath",
			"name",
		]);
	});
});
