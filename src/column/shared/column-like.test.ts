import { describe, expectTypeOf, it } from "bun:test";
import { array } from "../array";
import { bigint } from "../bigint";
import { blob } from "../blob";
import { boolean } from "../boolean";
import { bytes } from "../bytes";
import { custom } from "../custom";
import { date } from "../date";
import { json } from "../json";
import { number } from "../number";
import { serial } from "../serial";
import { string } from "../string";
import type {
	DoesColumnLikeHaveOrderingSemantics,
	GetColumnFromColumnLike,
	InferOutputTypeFromColumnLike,
} from "./column-like";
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

describe("GetColumnFromColumnLike", () => {
	it("should return the column itself for a bare column", () => {
		const strCol = string()["~build"](mockTable, "status");
		type StrCol = typeof strCol;

		expectTypeOf<GetColumnFromColumnLike<StrCol>>().toEqualTypeOf<StrCol>();

		const numCol = number()["~build"](mockTable, "count");
		type NumCol = typeof numCol;

		expectTypeOf<GetColumnFromColumnLike<NumCol>>().toEqualTypeOf<NumCol>();
	});

	it("should extract the inner column from a ColumnWithKeyPath", () => {
		const col = json<{ region: string }>()["~build"](mockTable, "data");
		const regionCol = col.keyPath("region");
		type RegionCol = typeof regionCol;

		expectTypeOf<GetColumnFromColumnLike<RegionCol>>().toEqualTypeOf<
			typeof col
		>();
	});

	it("should extract the inner column from a manually constructed ColumnWithKeyPath", () => {
		const col = string()["~build"](mockTable, "status");
		type ManualCol = ColumnWithKeyPath<typeof col, "length">;

		expectTypeOf<GetColumnFromColumnLike<ManualCol>>().toEqualTypeOf<
			typeof col
		>();
	});
});

describe("DoesColumnLikeHaveOrderingSemantics", () => {
	it("should be true for columns whose select value is sortable (string, number, serial, date, bigint, boolean, array, bytes)", () => {
		const strCol = string()["~build"](mockTable, "str");
		const numCol = number()["~build"](mockTable, "num");
		const serialCol = serial()["~build"](mockTable, "id");
		const dateCol = date()["~build"](mockTable, "createdAt");
		const bigCol = bigint()["~build"](mockTable, "big");
		const boolCol = boolean()["~build"](mockTable, "flag");
		const arrayCol = array()["~build"](mockTable, "tags");
		const bytesCol = bytes()["~build"](mockTable, "buf");

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof strCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof numCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof serialCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof dateCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof bigCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof boolCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof arrayCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof bytesCol>
		>().toEqualTypeOf<true>();
	});

	it("should be false for columns whose select value is not sortable (blob, json, custom objects)", () => {
		const blobCol = blob()["~build"](mockTable, "file");
		const jsonCol = json<{ a: string }>()["~build"](mockTable, "data");
		const customCol = custom({
			decode: (val: { name: string }) => val,
			encode: (val: { name: string }) => val,
			isDecoded: (val) => typeof val === "object",
		})["~build"](mockTable, "person");

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof blobCol>
		>().toEqualTypeOf<false>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof jsonCol>
		>().toEqualTypeOf<false>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof customCol>
		>().toEqualTypeOf<false>();
	});

	it("should be false for nullable sortable columns (select value includes null)", () => {
		const nullableStrCol = string().nullable()["~build"](mockTable, "nickname");
		const nullableNumCol = number().nullable()["~build"](mockTable, "score");

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof nullableStrCol>
		>().toEqualTypeOf<false>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof nullableNumCol>
		>().toEqualTypeOf<false>();
	});

	it("should be true for a ColumnWithKeyPath resolving to a sortable value", () => {
		const col = json<{ user: { id: string; age: number } }>()["~build"](
			mockTable,
			"data",
		);

		const idCol = col.keyPath("user.id");
		const ageCol = col.keyPath("user.age");

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof idCol>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof ageCol>
		>().toEqualTypeOf<true>();
	});

	it("should be true for a string/array/bytes `length` keypath (resolves to number)", () => {
		const strLength = string()["~build"](mockTable, "name").keyPath("length");
		const arrLength = array()["~build"](mockTable, "tags").keyPath("length");
		const bytesLength = bytes<Uint8Array>()
			["~build"](mockTable, "buf")
			.keyPath("length");

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof strLength>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof arrLength>
		>().toEqualTypeOf<true>();
		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof bytesLength>
		>().toEqualTypeOf<true>();
	});

	it("should be false for a ColumnWithKeyPath resolving to a non-sortable value", () => {
		const col = json<{ meta: { tags: string[] } }>()["~build"](
			mockTable,
			"data",
		);

		const tagsCol = col.keyPath("meta" as never);

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<typeof tagsCol>
		>().toEqualTypeOf<false>();
	});

	it("should be false for a keypath missing from the type", () => {
		const col = json<{ user: { id: string } }>()["~build"](mockTable, "data");
		type MissingPathCol = ColumnWithKeyPath<typeof col, "user.email">;

		expectTypeOf<
			DoesColumnLikeHaveOrderingSemantics<MissingPathCol>
		>().toEqualTypeOf<false>();
	});
});
