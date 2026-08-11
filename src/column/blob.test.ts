import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { BlobColumn, blob } from "./blob";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(blob.name, () => {
	it("should preserve chained blob and file types and built column surfaces", () => {
		const blobBuilder = blob<Blob>().nullable();
		type blobBuilder = (typeof blobBuilder)["~state"];
		const blobColumn = blobBuilder["~build"](mockTable, "payload");
		type blobColumn = typeof blobColumn;

		expectTypeOf<
			blobBuilder["inputType"] & blobBuilder["outputType"]
		>().toEqualTypeOf<Blob>();
		expectTypeOf<
			InferColumnTypeAsObject<blobColumn, "insert">
		>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<blobColumn, "select">
		>().toEqualTypeOf<{
			payload: Blob | null;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<blobColumn, "update">
		>().toEqualTypeOf<{
			payload?: Blob | null;
		}>();

		const fileBuilder = blob<File>().default(new File([], "foo.txt"));
		type fileBuilder = (typeof fileBuilder)["~state"];
		const fileColumn = fileBuilder["~build"](mockTable, "payload");
		type fileColumn = typeof fileColumn;

		expectTypeOf<
			fileBuilder["inputType"] & fileBuilder["outputType"]
		>().toEqualTypeOf<File>();
		expectTypeOf<
			InferColumnTypeAsObject<fileColumn, "insert">
		>().toEqualTypeOf<{
			payload?: File | undefined;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<fileColumn, "select">
		>().toEqualTypeOf<{
			payload: File;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<fileColumn, "update">
		>().toEqualTypeOf<{
			payload?: File | undefined;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = blob<Blob>()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: Blob;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: Blob;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: Blob;
		}>();
	});
});

describe(BlobColumn.name, () => {
	const { keyPath } = BlobColumn.prototype;

	describe(keyPath.name, () => {
		it("should validate blobs", () => {
			const blobCol = blob<Blob>()["~build"](mockTable, "blob");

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

		it("should preserve the concrete column and literal keyPath types", () => {
			const blobCol = blob<Blob>()["~build"](mockTable, "blob");

			const kpSize = blobCol.keyPath("size");
			expectTypeOf<typeof kpSize.column>().toExtend<typeof blobCol>();
			expectTypeOf<typeof kpSize.keyPath>().toEqualTypeOf<"size">();

			const kpType = blobCol.keyPath("type");
			expectTypeOf<typeof kpType.column>().toExtend<typeof blobCol>();
			expectTypeOf<typeof kpType.keyPath>().toEqualTypeOf<"type">();

			const fileCol = blob<File>()["~build"](mockTable, "blob");
			const kpLast = fileCol.keyPath("lastModified");
			expectTypeOf<typeof kpLast.column>().toExtend<typeof fileCol>();
			expectTypeOf<typeof kpLast.keyPath>().toEqualTypeOf<"lastModified">();
		});

		it("should validate files", () => {
			const fileCol = blob<File>()["~build"](mockTable, "blob");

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

describe(`${BlobColumn.name} ~check`, () => {
	it("accepts Blob (and File via subclass)", () => {
		const col = blob()["~build"](mockTable, "payload");
		const b = new Blob(["x"]);
		expect(col["~onInsert"](b)).toBe(b);
	});

	it("rejects non-Blob values with the type tag", () => {
		const err = expectToThrowDrizzlidbError(
			() => blob()["~build"](mockTable, "payload")["~onInsert"]("foo"),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
		expect(err.message).toContain("String");
	});

	it("should have Blob discriminant on built column", () => {
		const col = blob()["~build"](mockTable, "payload");
		expect(col["~type"]).toBe(ColumnTypeEnum.Blob);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Blob
		>();
	});
});
