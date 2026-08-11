import { describe, expect, expectTypeOf, it } from "bun:test";
import type { GetIndexablePathsFromObject } from "@/adapter/shared";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { CustomColumn, custom } from "./custom";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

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

type NestedSerializedClass = {
	user: {
		name: string;
		profile: {
			email: string;
			age: number;
		};
	};
	tags: Array<{ id: number; label: string }>;
};

class NestedClass {
	constructor(
		public user = {
			name: "Alice",
			profile: {
				age: 28,
				email: "alice@example.com",
			},
		},
		public tags = [{ id: 1, label: "admin" }],
	) {}

	static fromIdb(val: NestedSerializedClass): NestedClass {
		return new NestedClass(val.user, val.tags);
	}

	toIdb(): NestedSerializedClass {
		return { ...this };
	}
}

type NestedIndexablePaths = GetIndexablePathsFromObject<NestedSerializedClass>;

const mockTable = createMockTableReference();

describe(custom, () => {
	it("should strongly type itself with generics", () => {
		const classBuilder = custom<CustomClass, SerializedCustomClass>({
			decode: CustomClass.fromIdb,
			encode: (val) => val.toIdb(),
			isDecoded: (val) => val instanceof CustomClass,
		});
		const classColumn = classBuilder["~build"](mockTable, "person");

		type ClassBuilder = (typeof classBuilder)["~state"];
		type ClassColumn = typeof classColumn;
		expectTypeOf<
			ClassBuilder["inputType"] & ClassBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			ClassBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<
			InferColumnTypeAsObject<ClassColumn, "insert">
		>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<ClassColumn, "select">
		>().toEqualTypeOf<{
			person: CustomClass;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<ClassColumn, "update">
		>().toEqualTypeOf<{
			person?: CustomClass;
		}>();
	});

	it("should strongly type itself with factory `custom()`", () => {
		const classBuilder = custom({
			decode: CustomClass.fromIdb,
			encode: (val: CustomClass): SerializedCustomClass => val.toIdb(),
			isDecoded: (val) => val instanceof CustomClass,
		});
		const classColumn = classBuilder["~build"](mockTable, "custom_person");

		type classBuilder = (typeof classBuilder)["~state"];
		type classColumn = typeof classColumn;
		expectTypeOf<
			classBuilder["inputType"] & classBuilder["outputType"]
		>().toEqualTypeOf<CustomClass>();
		expectTypeOf<
			classBuilder["dbType"]
		>().toEqualTypeOf<SerializedCustomClass>();
		expectTypeOf<
			InferColumnTypeAsObject<classColumn, "insert">
		>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<classColumn, "select">
		>().toEqualTypeOf<{
			custom_person: CustomClass;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<classColumn, "update">
		>().toEqualTypeOf<{
			custom_person?: CustomClass;
		}>();
	});

	it("should give the correct indexable paths for custom serialized objects", () => {
		expectTypeOf<CustomIndexablePaths>().toEqualTypeOf<"name" | "age">();
	});

	it("should give the correct nested indexable paths", () => {
		expectTypeOf<NestedIndexablePaths>().toEqualTypeOf<
			"user.name" | "user.profile.email" | "user.profile.age" | "tags.length"
		>();
	});
});

describe(CustomColumn, () => {
	const { keyPath } = CustomColumn.prototype;

	describe(keyPath, () => {
		it("should reject an empty keypath at runtime", () => {
			const col = custom({
				decode: CustomClass.fromIdb,
				encode: (val: CustomClass): SerializedCustomClass => val.toIdb(),
				isDecoded: (val) => val instanceof CustomClass,
			})["~build"](mockTable, "person");

			expectToThrowDrizzlidbError(
				//@ts-expect-error — empty string is not a valid indexable path
				() => col.keyPath(""),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should preserve the concrete column and literal keyPath types", () => {
			const col = custom({
				decode: NestedClass.fromIdb,
				encode: (val: NestedClass): NestedSerializedClass => val.toIdb(),
				isDecoded: (val) => val instanceof NestedClass,
			})["~build"](mockTable, "nested");

			const kp = col.keyPath("tags.length");
			expectTypeOf<typeof kp.column>().toExtend<typeof col>();
			expectTypeOf<typeof kp.keyPath>().toEqualTypeOf<"tags.length">();

			const kpEmail = col.keyPath("user.profile.email");
			expectTypeOf<typeof kpEmail.column>().toExtend<typeof col>();
			expectTypeOf<
				typeof kpEmail.keyPath
			>().toEqualTypeOf<"user.profile.email">();
		});

		describe(CustomClass, () => {
			it("should validate valid top-level paths", () => {
				const col = custom({
					decode: CustomClass.fromIdb,
					encode: (val: CustomClass): SerializedCustomClass => val.toIdb(),
					isDecoded: (val) => val instanceof CustomClass,
				})["~build"](mockTable, "pen");
				expect(col.keyPath("name")).toStrictEqual({
					column: col,
					keyPath: "name",
				});

				expect(col.keyPath("age")).toStrictEqual({
					column: col,
					keyPath: "age",
				});
			});

			it("should reject invalid paths", () => {
				const col = custom({
					decode: CustomClass.fromIdb,
					encode: (val: CustomClass): SerializedCustomClass => val.toIdb(),
					isDecoded: (val) => val instanceof CustomClass,
				})["~build"](mockTable, "person");

				//@ts-expect-error
				col.keyPath("unknown");

				//@ts-expect-error
				col.keyPath("nonexistent");
			});
		});

		describe(NestedClass, () => {
			it("should validate valid nested paths", () => {
				const col = custom({
					decode: NestedClass.fromIdb,
					encode: (val: NestedClass): NestedSerializedClass => val.toIdb(),
					isDecoded: (val) => val instanceof NestedClass,
				})["~build"](mockTable, "nested");

				expect(col.keyPath("user.name")).toStrictEqual({
					column: col,
					keyPath: "user.name",
				});

				expect(col.keyPath("user.profile.email")).toStrictEqual({
					column: col,
					keyPath: "user.profile.email",
				});

				expect(col.keyPath("user.profile.age")).toStrictEqual({
					column: col,
					keyPath: "user.profile.age",
				});

				expect(col.keyPath("tags.length")).toStrictEqual({
					column: col,
					keyPath: "tags.length",
				});
			});

			it("should reject invalid nested paths", () => {
				const col = custom({
					decode: NestedClass.fromIdb,
					encode: (val: NestedClass): NestedSerializedClass => val.toIdb(),
					isDecoded: (val) => val instanceof NestedClass,
				})["~build"](mockTable, "nested");

				//@ts-expect-error
				col.keyPath("user.unknown");

				//@ts-expect-error
				col.keyPath("user.profile.unknown");

				//@ts-expect-error
				col.keyPath("unknown.field");

				//@ts-expect-error
				col.keyPath("tags.unknown.label");
			});
		});
	});
});

describe(`${CustomColumn.name} ~check`, () => {
	it("wraps codec encode failures in CodecError", () => {
		const col = custom<string, string>({
			decode: (v) => v,
			encode: () => {
				throw new Error("boom");
			},
			isDecoded: (v) => typeof v === "string",
		})["~build"](mockTable, "c");

		expectToThrowDrizzlidbError(
			() => col["~onInsert"]("x"),
			DrizzlidbErrorCodeEnum.CodecError,
		);
	});

	it("should have Custom discriminant on built column", () => {
		const col = custom<string, string>({
			decode: (v) => v,
			encode: (v) => v,
			isDecoded: (v) => typeof v === "string",
		})["~build"](mockTable, "c");
		expect(col["~type"]).toBe(ColumnTypeEnum.Custom);
		expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
			typeof ColumnTypeEnum.Custom
		>();
	});
});
