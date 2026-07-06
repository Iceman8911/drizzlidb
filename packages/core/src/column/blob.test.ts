// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for empty object assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { BlobColumnBuilder, blob } from "./blob";
import { createTableMock } from "./shared/test";

describe(blob.name, () => {
	it("should preserve chained blob and file types and built column surfaces", () => {
		const blobBuilder = blob(Blob).nullable();
		type blobBuilder = (typeof blobBuilder)["~state"];
		const blobColumn = blobBuilder["~build"](createTableMock(), "payload");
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

		const fileBuilder = blob(File).default(new File([], "foo.txt"));
		type fileBuilder = (typeof fileBuilder)["~state"];
		const fileColumn = fileBuilder["~build"](createTableMock(), "payload");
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
		const col = blob(Blob)["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Blob }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Blob);
	});

	describe(BlobColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = blob(Blob).nullable()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Blob | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Blob | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = blob(Blob)
				.nullable()
				.default(new Blob([]))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Blob | null }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob | null }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Blob | null;
			}>();
		});
	});

	describe(BlobColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = blob(Blob)
				.default(new Blob([]))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Blob }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Blob }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(BlobColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = blob(Blob).readonly()["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});
});
