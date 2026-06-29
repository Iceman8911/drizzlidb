import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { ColumnTypeEnum } from "@repo/shared/column";
import { ColumnBuilder } from "./base";
import { custom } from "./custom";
import { ColumnIndexTypeEnum } from "./shared/enum";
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
		const classBuilder = custom<CustomClass, SerializedCustomClass>()
			.unique()
			.codec({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			});
		const classColumn = classBuilder["~build"](createTableMock(), "person");

		type ClassBuilder = (typeof classBuilder)["~state"];
		type ClassColumn = typeof classColumn.$infer;
		expectTypeOf<
			ClassBuilder["inputType"] & ClassBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			ClassBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<ClassColumn["insert"]>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<ClassColumn["select"]>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<ClassColumn["update"]>().toEqualTypeOf<{
			person?: CustomClass;
		}>();
	});

	it("should strongly type itself with `.codec()`", () => {
		const classBuilder = custom().codec({
			from: CustomClass.fromIdb,
			to: (val: CustomClass): SerializedCustomClass => val.toIdb(),
		});
		const classColumn = classBuilder["~build"](
			createTableMock(),
			"custom_person",
		);

		type classBuilder = (typeof classBuilder)["~state"];
		type classColumn = typeof classColumn.$infer;
		expectTypeOf<
			classBuilder["inputType"] & classBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			classBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<classColumn["insert"]>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<classColumn["select"]>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<classColumn["update"]>().toEqualTypeOf<{
			custom_person?: CustomClass;
		}>();
	});

	it("should throw when `.codec()` is called twice", () => {
		const classBuilder = custom().codec({
			from: CustomClass.fromIdb,
			to: (val: CustomClass): SerializedCustomClass => val.toIdb(),
		});

		expectToThrowDrizzlidbError(() => {
			classBuilder.codec({
				from: CustomClass.fromIdb,
				to: (val: CustomClass): SerializedCustomClass => val.toIdb(),
			});
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});

	it("should require key paths for custom indexable objects", () => {
		expectTypeOf<CustomIndexablePaths>().toEqualTypeOf<"name" | "age">();

		const indexBuilder = custom<CustomClass, SerializedCustomClass>()
			.codec({
				from: (val) => new CustomClass(val.name, val.age),
				to: (val) => ({ age: val.age, name: val.name }),
			})
			.index(
				{ path: "name", type: ColumnTypeEnum.String },
				{ path: "age", type: ColumnTypeEnum.Number },
			);

		expect(indexBuilder["~cfg"].idxs?.map((i) => i.path)).toEqual([
			"name",
			"age",
		]);
	});

	it("should throw when built without codec", () => {
		expectToThrowDrizzlidbError(
			() =>
				custom<CustomClass, SerializedCustomClass>()["~build"](
					createTableMock(),
					"person",
				),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	describe(ColumnBuilder.prototype.nullable.name, () => {
		it("should produce correct nullable column surface", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.nullable()
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
			expect(col["~cfg"].isNullable).toBe(true);
		});

		it("should combine nullable with default", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.nullable()
				.default(new CustomClass())
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{
				x: CustomClass | null;
			}>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{
				x?: CustomClass | null;
			}>();
		});
	});

	describe(ColumnBuilder.prototype.default.name, () => {
		it("should produce correct insert type with value form", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.default(new CustomClass())
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expect(col["~cfg"].defaultVal?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.readonly.name, () => {
		it("should produce correct readonly column surface", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.readonly()
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{}>();
			expect(col["~cfg"].isReadonly).toBe(true);
		});
	});

	describe(ColumnBuilder.prototype.update.name, () => {
		it("should produce correct update type with value form", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.update(new CustomClass("x", 1))
				["~build"](createTableMock(), "x");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ x: CustomClass }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ x?: CustomClass }>();
			expect(col["~cfg"].updater?.kind).toBe("val");
		});
	});

	describe(ColumnBuilder.prototype.primary.name, () => {
		it("should produce correct type surface and config", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.primary({ name: "pk_idx" })
				["~build"](createTableMock(), "pk");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ pk: CustomClass }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ pk: CustomClass }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ pk?: CustomClass }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Primary);
		});
	});

	describe(ColumnBuilder.prototype.unique.name, () => {
		it("should produce correct type surface and config", () => {
			const col = custom<CustomClass, SerializedCustomClass>()
				.codec({
					from: CustomClass.fromIdb,
					to: (val) => val.toIdb(),
				})
				.unique({ name: "uq_idx" })
				["~build"](createTableMock(), "uq");
			type col = typeof col.$infer;

			expectTypeOf<col["insert"]>().toEqualTypeOf<{ uq: CustomClass }>();
			expectTypeOf<col["select"]>().toEqualTypeOf<{ uq: CustomClass }>();
			expectTypeOf<col["update"]>().toEqualTypeOf<{ uq?: CustomClass }>();
			expect(col["~cfg"].idxs?.[0]?.type).toBe(ColumnIndexTypeEnum.Unique);
		});
	});
});
