import { describe, expect, expectTypeOf, it } from "bun:test";
import { BinaryColumnBuilder } from "./binary";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	ColumnBuilderHelper_Ctor,
	ColumnBuilderHelper_Err,
	ColumnBuilderHelper_Factory,
	ColumnBuilderHelper_getSymbolName,
	ColumnBuilderHelper_RandName,
	type ColumnBuilderHelper_State,
	ColumnBuilderHelper_Throw,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import { createTableMock } from "./shared/test";

describe(BinaryColumnBuilder.name, () => {
	it("should preserve chained binary types and built column surfaces", () => {
		const blobBuilder = BinaryColumnBuilder().type(Blob).nullable();
		type blobBuilder = (typeof blobBuilder)[ColumnBuilderHelper_State];
		const blobColumn = blobBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"payload",
		);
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
			.default({ value: new ArrayBuffer(0) });
		type bufferBuilder = (typeof bufferBuilder)[ColumnBuilderHelper_State];
		const bufferColumn = bufferBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"buffer",
		);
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
		expect(blobBuilder[ColumnBuilderHelper_Config].idxPaths).toEqual([
			"size",
			"type",
		]);

		const fileBuilder = BinaryColumnBuilder()
			.type(File)
			.index({
				paths: ["size", "type", "lastModified", "name"],
			});
		expect(fileBuilder[ColumnBuilderHelper_Config].idxPaths).toEqual([
			"size",
			"type",
			"lastModified",
			"name",
		]);
	});
});
