import { describe, expectTypeOf, it } from "bun:test";
import { custom } from "../custom";
import { json } from "../json";
import { number } from "../number";
import { string } from "../string";
import type { InferOutputTypeFromColumnLike } from "./column-like";
import type { ColumnWithKeyPath } from "./keypath";
import { createMockTableReference } from "./test-util";

const mockTable = createMockTableReference();

describe("InferInputTypeFromColumnLike", () => {
	it("should resolve the insert value type of a bare column", () => {
		const strCol = string()["~build"](mockTable, "status");
		type StrCol = typeof strCol;

		expectTypeOf<
			InferOutputTypeFromColumnLike<StrCol>
		>().toEqualTypeOf<string>();

		const numCol = number()["~build"](mockTable, "count");
		type NumCol = typeof numCol;
		expectTypeOf<
			InferOutputTypeFromColumnLike<NumCol>
		>().toEqualTypeOf<number>();
	});

	it("should resolve the value at a flat keypath of a ColumnWithKeyPath", () => {
		const col = json<{
			user: { id: string; age: number };
			region: string;
		}>()["~build"](mockTable, "data");

		const regionCol = col.keyPath("region");
		type RegionCol = typeof regionCol;

		expectTypeOf<
			InferOutputTypeFromColumnLike<RegionCol>
		>().toEqualTypeOf<string>();
	});

	it("should resolve the value at a nested keypath of a ColumnWithKeyPath", () => {
		const col = json<{
			user: { id: string; age: number };
		}>()["~build"](mockTable, "data");

		const idCol = col.keyPath("user.id");
		type IdCol = typeof idCol;

		expectTypeOf<
			InferOutputTypeFromColumnLike<IdCol>
		>().toEqualTypeOf<string>();

		const ageCol = col.keyPath("user.age");
		type AgeCol = typeof ageCol;
		expectTypeOf<
			InferOutputTypeFromColumnLike<AgeCol>
		>().toEqualTypeOf<number>();
	});

	it("should resolve values inside a custom column's nested serialized shape", () => {
		const col = custom({
			decode: (val: { name: string; age: number }) => val,
			encode: (val: { name: string; age: number }) => val,
			isDecoded: () => true,
		})["~build"](mockTable, "person");

		const nameCol = col.keyPath("name");
		type NameCol = typeof nameCol;
		expectTypeOf<
			InferOutputTypeFromColumnLike<NameCol>
		>().toEqualTypeOf<string>();

		const ageCol = col.keyPath("age");
		type AgeCol = typeof ageCol;
		expectTypeOf<
			InferOutputTypeFromColumnLike<AgeCol>
		>().toEqualTypeOf<number>();
	});

	it("should resolve `never` for a keypath missing from the insert type", () => {
		const col = json<{ user: { id: string } }>()["~build"](mockTable, "data");
		type Col = typeof col;
		type MissingPathCol = ColumnWithKeyPath<Col, "user.email">;

		expectTypeOf<
			InferOutputTypeFromColumnLike<MissingPathCol>
		>().toEqualTypeOf<never>();
	});
});
