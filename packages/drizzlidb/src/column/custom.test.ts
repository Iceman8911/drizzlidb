// biome-ignore-all lint/complexity/noBannedTypes: <Just for a test example sake>
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import type { IdbTypeGetIndexablePaths } from "../shared/types/idb";
import { CustomColumnBuilder } from "./custom";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	type ColumnBuilderHelper_State,
} from "./shared/column-builder-helpers";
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

type CustomIndexablePaths = IdbTypeGetIndexablePaths<SerializedCustomClass>;

describe(CustomColumnBuilder.name, () => {
	it("should strongly type itself with generics", () => {
		const classBuilder = CustomColumnBuilder<
			CustomClass,
			SerializedCustomClass
		>()
			.unique()
			.codec({
				fromDb: CustomClass.fromIdb,
				toDb: (val) => val.toIdb(),
			});
		const classColumn = classBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"person",
		);

		type ClassBuilder = (typeof classBuilder)[ColumnBuilderHelper_State];
		type ClassColumn = typeof classColumn.$infer;
		expectTypeOf<
			ClassBuilder["selectSurface"]["valueType"]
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
		const classBuilder = CustomColumnBuilder().codec({
			fromDb: CustomClass.fromIdb,
			toDb: (val) => val.toIdb(),
		});
		const classColumn = classBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"custom_person",
		);

		type classBuilder = (typeof classBuilder)[ColumnBuilderHelper_State];
		type classColumn = typeof classColumn.$infer;
		expectTypeOf<
			classBuilder["selectSurface"]["valueType"]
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
		const classBuilder = CustomColumnBuilder().codec({
			fromDb: CustomClass.fromIdb,
			toDb: (val) => val.toIdb(),
		});

		expectToThrowDrizzlidbError(() => {
			classBuilder.codec({
				fromDb: CustomClass.fromIdb,
				toDb: (val) => val.toIdb(),
			});
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should require key paths for custom indexable objects", () => {
		expectTypeOf<CustomIndexablePaths>().toEqualTypeOf<"name" | "age">();

		const indexBuilder = CustomColumnBuilder<
			CustomClass,
			SerializedCustomClass
		>()
			.codec({
				fromDb: (val) => new CustomClass(val.name, val.age),
				toDb: (val) => ({ age: val.age, name: val.name }),
			})
			.index({
				paths: ["name", "age"],
			});

		expect(indexBuilder[ColumnBuilderHelper_Config].idxPaths).toEqual([
			"name",
			"age",
		]);
	});
});
