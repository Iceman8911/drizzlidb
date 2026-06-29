import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { ColumnTypeEnum } from "@repo/shared/column";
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
		const classBuilder = custom<CustomClass, SerializedCustomClass>()
			.unique()
			.codec({
				from: CustomClass.fromIdb,
				to: (val) => val.toIdb(),
			});
		const classColumn = classBuilder["~build"](createTableMock(), "person");

		type ClassBuilder = (typeof classBuilder)["~state"];
		type ClassColumn = typeof classColumn.$infer;
		expectTypeOf<ClassBuilder["inputType"]>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			ClassBuilder["outputType"]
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
		expectTypeOf<classBuilder["inputType"]>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			classBuilder["outputType"]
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
});
