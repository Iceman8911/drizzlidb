// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { ColumnBuilder } from "./base";
import { custom } from "./custom";
import { createTableMock } from "./shared/test";

type SerializedCustomClass = {
	name: string;
	age: number;
};

class CustomClass {
	constructor(
		public name = "Bob",
		public age = 37,
	) {}

	static fromIdb(val: SerializedCustomClass): CustomClass {
		return new CustomClass(val.name, val.age);
	}

	getId() {
		return `${this.name}-${this.age}`;
	}

	toIdb(): SerializedCustomClass {
		return { ...this };
	}
}

type CustomIndexablePaths = GetIndexablePathsFromObject<SerializedCustomClass>;

describe(custom.name, () => {
	it("should strongly type itself with generics", () => {
		const classBuilder = custom<CustomClass, SerializedCustomClass>({
			from: CustomClass.fromIdb,
			to: (val) => val.toIdb(),
		});
		const classColumn = classBuilder["~build"](createTableMock(), "person");

		type ClassBuilder = (typeof classBuilder)["~state"];
		type ClassColumn = typeof classColumn;
		expectTypeOf<
			ClassBuilder["inputType"] & ClassBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			ClassBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<ClassColumn["$inferInsert"]>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<ClassColumn["$inferSelect"]>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<ClassColumn["$inferUpdate"]>().toEqualTypeOf<{
			person?: CustomClass;
		}>();
	});

	it("should strongly type itself with factory `custom()`", () => {
		const classBuilder = custom({
			from: CustomClass.fromIdb,
			to: (val: CustomClass): SerializedCustomClass => val.toIdb(),
		});
		const classColumn = classBuilder["~build"](
			createTableMock(),
			"custom_person",
		);

		type classBuilder = (typeof classBuilder)["~state"];
		type classColumn = typeof classColumn;
		expectTypeOf<
			classBuilder["inputType"] & classBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			classBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<classColumn["$inferInsert"]>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<classColumn["$inferSelect"]>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<classColumn["$inferUpdate"]>().toEqualTypeOf<{
			custom_person?: CustomClass;
		}>();
	});

	it("should give the correct indexable paths for custom serialized objects", () => {
		expectTypeOf<CustomIndexablePaths>().toEqualTypeOf<"name" | "age">();
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = custom<CustomClass, SerializedCustomClass>({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			})
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = custom<CustomClass, SerializedCustomClass>({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			})
				.nullable()
				.default(new CustomClass())
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = custom<CustomClass, SerializedCustomClass>({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			})
				.default(new CustomClass())
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = custom<CustomClass, SerializedCustomClass>({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			})
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = custom<CustomClass, SerializedCustomClass>({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			})
				.update(new CustomClass("x", 1))
				["~build"](createTableMock(), "x");
			type col = typeof col;

			expectTypeOf<col["$inferInsert"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["$inferSelect"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["$inferUpdate"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});
});
