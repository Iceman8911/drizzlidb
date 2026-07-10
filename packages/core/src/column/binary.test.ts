import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { binary } from "./binary";
import { ColumnIndexTypeEnum } from "./shared/enum";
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

	it("should produce correct bare column surface", () => {
		const col = binary(Blob)["~build"](createTableMock(), "x");
		type col = typeof col.$infer;

		expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Blob }>();
		expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Blob }>();
		expect(col["~cfg"].type.column).toBe(ColumnTypeEnum.Binary);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = binary(Blob).nullable()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Blob | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Blob | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: Blob | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = binary(Uint8Array)
				.nullable()
				.default(new Uint8Array(0))
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: Uint8Array | null }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Uint8Array | null }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: Uint8Array | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = binary(Uint8Array)
				.default(new Uint8Array(0))
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: Uint8Array }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Uint8Array }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = binary(Blob).readonly()["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = binary(Blob)
				.update(new Blob())
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: Blob }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: Blob }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = binary(Blob)
				.primary({ name: "pk_idx", path: "size", type: ColumnTypeEnum.Number })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: Blob }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: Blob }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: Blob }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = binary(Blob)
				.unique({ name: "uq_idx", path: "type", type: ColumnTypeEnum.String })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: Blob }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: Blob }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: Blob }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
		});
	});
});
