// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { ColumnTypeEnum } from "@repo/shared/column";
import { bytes } from "./bytes";
import { createTableMock } from "./shared/test";

describe(bytes.name, () => {
	it("should preserve chained binary types and built column surfaces", () => {
		const uint8Builder = bytes(Uint8Array).nullable();
		type uint8Builder = (typeof uint8Builder)["~state"];
		const uint8Column = uint8Builder["~build"](createTableMock(), "payload");
		type uint8Column = typeof uint8Column;

		expectTypeOf<
			uint8Builder["inputType"] & uint8Builder["outputType"]
		>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<uint8Column["$inferInsert"]>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<uint8Column["$inferSelect"]>().toEqualTypeOf<{
			payload: Uint8Array | null;
		}>();
		expectTypeOf<uint8Column["$inferUpdate"]>().toEqualTypeOf<{
			payload?: Uint8Array | null;
		}>();

		const bufferBuilder = bytes(ArrayBuffer).default(new ArrayBuffer(0));
		type bufferBuilder = (typeof bufferBuilder)["~state"];
		const bufferColumn = bufferBuilder["~build"](createTableMock(), "buffer");
		type bufferColumn = typeof bufferColumn;

		expectTypeOf<
			bufferBuilder["inputType"] & bufferBuilder["outputType"]
		>().toEqualTypeOf<ArrayBuffer>();
		expectTypeOf<bufferColumn["$inferInsert"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();
		expectTypeOf<bufferColumn["$inferSelect"]>().toEqualTypeOf<{
			buffer: ArrayBuffer;
		}>();
		expectTypeOf<bufferColumn["$inferUpdate"]>().toEqualTypeOf<{
			buffer?: ArrayBuffer;
		}>();

		const dataViewBuilder = bytes(DataView).nullable();
		type dataViewBuilder = (typeof dataViewBuilder)["~state"];
		const dataViewColumn = dataViewBuilder["~build"](createTableMock(), "view");
		type dataViewColumn = typeof dataViewColumn;

		expectTypeOf<
			dataViewBuilder["inputType"] & dataViewBuilder["outputType"]
		>().toEqualTypeOf<DataView>();
		expectTypeOf<dataViewColumn["$inferInsert"]>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<dataViewColumn["$inferSelect"]>().toEqualTypeOf<{
			view: DataView | null;
		}>();
		expectTypeOf<dataViewColumn["$inferUpdate"]>().toEqualTypeOf<{
			view?: DataView | null;
		}>();
	});

	it("should produce correct bare column surface", () => {
		const col = bytes(Uint8Array)["~build"](createTableMock(), "x");
		type col = typeof col;

		expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Uint8Array }>();
		expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Uint8Array }>();
		expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Uint8Array }>();
		expect(col["~cfg"].type).toBe(ColumnTypeEnum.Bytes);
	});

	describe(bytes.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = bytes(Uint8Array)
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x: Uint8Array | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: Uint8Array | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Uint8Array | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = bytes(Uint8Array)
				.nullable()
				.default(new Uint8Array(0))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: Uint8Array | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: Uint8Array | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: Uint8Array | null;
			}>();
		});
	});

	describe(bytes.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = bytes(Uint8Array)
				.default(new Uint8Array(0))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: Uint8Array }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Uint8Array }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(bytes.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = bytes(Uint8Array)
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(bytes.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = bytes(Uint8Array)
				.update(new Uint8Array(0))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: Uint8Array }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: Uint8Array }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});
});
