import { describe, expect, expectTypeOf, it } from "bun:test";
import { BlobColumn, blob } from "./blob";

describe(blob.name, () => {
	it("should preserve chained blob and file types and built column surfaces", () => {
		const blobBuilder = blob<Blob>().nullable();
		type blobBuilder = (typeof blobBuilder)["~state"];
		const blobColumn = blobBuilder["~build"]("mock", "payload");
		type blobColumn = typeof blobColumn;

		expectTypeOf<
			blobBuilder["inputType"] & blobBuilder["outputType"]
		>().toEqualTypeOf<Blob>();
		expectTypeOf<blobColumn["$inferInsert"]>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<blobColumn["$inferSelect"]>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<blobColumn["$inferUpdate"]>().toEqualTypeOf<{
			payload?: Blob | null;
		}>();

		const fileBuilder = blob<File>().default(new File([], "foo.txt"));
		type fileBuilder = (typeof fileBuilder)["~state"];
		const fileColumn = fileBuilder["~build"]("mock", "payload");
		type fileColumn = typeof fileColumn;

		expectTypeOf<
			fileBuilder["inputType"] & fileBuilder["outputType"]
		>().toEqualTypeOf<File>();
		expectTypeOf<fileColumn["$inferInsert"]>().toEqualTypeOf<{
			payload?: File | undefined;
		}>();
		expectTypeOf<fileColumn["$inferSelect"]>().toEqualTypeOf<{
			payload: File;
		}>();
		expectTypeOf<fileColumn["$inferUpdate"]>().toEqualTypeOf<{
			payload?: File | undefined;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = blob<Blob>()["~build"]("mock", "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Blob }>();
	});
});

describe(BlobColumn.name, () => {
	const { keyPath } = BlobColumn.prototype;

	describe(keyPath.name, () => {
		it("should validate blobs", () => {
			const blobCol = blob<Blob>()["~build"]("table", "blob");

			expect(blobCol.keyPath("size")).toStrictEqual({
				column: blobCol,
				keyPath: "size",
			});

			expect(blobCol.keyPath("type")).toStrictEqual({
				column: blobCol,
				keyPath: "type",
			});

			//@ts-expect-error
			blobCol.keyPath("unknown key path");
		});

		it("should validate files", () => {
			const fileCol = blob<File>()["~build"]("table", "blob");

			expect(fileCol.keyPath("size")).toStrictEqual({
				column: fileCol,
				keyPath: "size",
			});

			expect(fileCol.keyPath("type")).toStrictEqual({
				column: fileCol,
				keyPath: "type",
			});

			expect(fileCol.keyPath("lastModified")).toStrictEqual({
				column: fileCol,
				keyPath: "lastModified",
			});

			expect(fileCol.keyPath("size")).toStrictEqual({
				column: fileCol,
				keyPath: "size",
			});

			//@ts-expect-error
			fileCol.keyPath("unknown key path");
		});
	});
});
