import { describe, expect, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import {
	dedupeSortableValues,
	getAdapterKeyType,
	getAdapterSortableValueType,
	getDifferenceOfSortableValues,
	getIdFromAdapterKey,
	getIdFromAdapterSortableValue,
	getIntersectionOfSortableValues,
	getKeyPathFragments,
	getUnionOfSortableValues,
	getValueAtKeyPathInObject,
	isSortableAdapterValue,
	isValidAdapterKey,
	normalizeKeyPath,
} from "./util";

describe(isValidAdapterKey.name, () => {
	it("valid primitives and binary types", () => {
		expect(isValidAdapterKey(1)).toBeTrue();
		expect(isValidAdapterKey("1")).toBeTrue();
		expect(isValidAdapterKey(new Date(1))).toBeTrue();
		expect(isValidAdapterKey(new ArrayBuffer(1))).toBeTrue();
		expect(isValidAdapterKey(new Uint8Array([1]))).toBeTrue();
	});

	it("invalid values", () => {
		expect(isValidAdapterKey(null)).toBeFalse();
		expect(isValidAdapterKey(undefined)).toBeFalse();
		expect(isValidAdapterKey({})).toBeFalse();
		expect(isValidAdapterKey(new Set())).toBeFalse();
		expect(isValidAdapterKey(new Blob([]))).toBeFalse();
	});

	it("arrays including nested arrays", () => {
		expect(isValidAdapterKey([])).toBeTrue();
		expect(isValidAdapterKey([1, "x"])).toBeTrue();
		expect(isValidAdapterKey([[1]])).toBeTrue();
		expect(isValidAdapterKey([1, [2, [3]]])).toBeTrue();
	});

	it("rejects arrays containing invalid values", () => {
		expect(isValidAdapterKey([1, {}])).toBeFalse();
		expect(isValidAdapterKey([1, null])).toBeFalse();
	});

	it("typed arrays with byteOffset", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);
		expect(isValidAdapterKey(view)).toBeTrue();
	});
});

describe(getIdFromAdapterKey.name, () => {
	it("primitives", () => {
		expect(getIdFromAdapterKey("abc")).toBe("string:abc");
		expect(getIdFromAdapterKey(42)).toBe("number:42");
	});

	it("dates", () => {
		const d = new Date(12345);
		expect(getIdFromAdapterKey(d)).toBe(`date:${d.getTime()}`);
	});

	it("buffers and typed arrays produce content-derived ids", () => {
		const buf = new Uint8Array([1, 2, 3]).buffer;
		const bufId = getIdFromAdapterKey(buf);
		expect(bufId.startsWith(`buffer:${buf.byteLength}:[`)).toBeTrue();

		const ta = new Uint16Array([1, 2]);
		const taId = getIdFromAdapterKey(ta);
		expect(taId.startsWith(`typedArray:${ta.constructor.name}:[`)).toBeTrue();
	});

	it("binary ids are content-sensitive (distinct bytes → distinct ids)", () => {
		const a = new Uint8Array([1, 2, 3, 4]);
		const b = new Uint8Array([5, 6, 7, 8]);
		expect(getIdFromAdapterKey(a)).not.toBe(getIdFromAdapterKey(b));
	});

	it("arrays and nested arrays", () => {
		expect(getIdFromAdapterKey([])).toBe("array:[]");

		expect(getIdFromAdapterKey([1, "a"])).toBe("array:[number:1,string:a]");

		expect(getIdFromAdapterKey([1, [2]])).toBe(
			"array:[number:1,array:[number:2]]",
		);

		expect(getIdFromAdapterKey([1, [2, [3]]])).toBe(
			"array:[number:1,array:[number:2,array:[number:3]]]",
		);
	});

	it("typed array byteOffset correctness", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);

		// Only the bytes within the view's window should contribute to the id.
		expect(getIdFromAdapterKey(view)).toBe(
			getIdFromAdapterKey(new Uint8Array([0, 0, 0, 0]).subarray(1, 3)),
		);
		expect(
			getIdFromAdapterKey(view).startsWith("typedArray:Uint8Array:["),
		).toBeTrue();
	});

	it("throws on unknown types", () => {
		const bad = { x: 1 };

		expectToThrowDrizzlidbError(
			() => getIdFromAdapterKey(bad as never),
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});

describe(getValueAtKeyPathInObject.name, () => {
	it("returns undefined for null or undefined obj", () => {
		expect(getValueAtKeyPathInObject(null, "foo")).toBeUndefined();
		expect(getValueAtKeyPathInObject(undefined, "foo")).toBeUndefined();
	});

	it("returns undefined for non-object obj", () => {
		expect(getValueAtKeyPathInObject(42, "foo")).toBeUndefined();
		expect(getValueAtKeyPathInObject("str", "foo")).toBeUndefined();
		expect(getValueAtKeyPathInObject(true, "foo")).toBeUndefined();
	});

	it("returns the value for a single-level key", () => {
		const obj = { id: 42, name: "test" };
		expect(getValueAtKeyPathInObject(obj, "id")).toBe(42);
		expect(getValueAtKeyPathInObject(obj, "name")).toBe("test");
	});

	it("returns undefined for a missing key", () => {
		const obj = { id: 42 };
		expect(getValueAtKeyPathInObject(obj, "missing")).toBeUndefined();
	});

	it("traverses nested objects with dot notation", () => {
		const obj = { user: { profile: { id: 1 } } };
		expect(getValueAtKeyPathInObject(obj, "user")).toEqual({
			profile: { id: 1 },
		});
		expect(getValueAtKeyPathInObject(obj, "user.profile")).toEqual({ id: 1 });
		expect(getValueAtKeyPathInObject(obj, "user.profile.id")).toBe(1);
	});

	it("returns undefined when an intermediate key is missing", () => {
		const obj = { user: { profile: { id: 1 } } };
		expect(getValueAtKeyPathInObject(obj, "user.missing.id")).toBeUndefined();
		expect(
			getValueAtKeyPathInObject(obj, "missing.profile.id"),
		).toBeUndefined();
	});

	it("returns the value when the path ends at an object", () => {
		const obj = { a: { b: { c: 1 } } };
		expect(getValueAtKeyPathInObject(obj, "a")).toEqual({ b: { c: 1 } });
		expect(getValueAtKeyPathInObject(obj, "a.b")).toEqual({ c: 1 });
	});

	it("throws for empty path string", () => {
		const obj = { foo: "bar" };
		expectToThrowDrizzlidbError(
			() => getValueAtKeyPathInObject(obj, ""),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("returns nested primitives", () => {
		const obj = { a: { b: "hello", c: true, d: null, e: 3.14 } };
		expect(getValueAtKeyPathInObject(obj, "a.b")).toBe("hello");
		expect(getValueAtKeyPathInObject(obj, "a.c")).toBeTrue();
		expect(getValueAtKeyPathInObject(obj, "a.d")).toBeNull();
		expect(getValueAtKeyPathInObject(obj, "a.e")).toBe(3.14);
	});

	it("returns undefined for path through a primitive", () => {
		const obj = { a: { b: "hello" } };
		expect(getValueAtKeyPathInObject(obj, "a.b.c")).toBeUndefined();
	});

	it("handles arrays inside objects", () => {
		const obj = { items: [1, 2, 3] };
		expect(getValueAtKeyPathInObject(obj, "items")).toEqual([1, 2, 3]);
	});
});

describe(getKeyPathFragments.name, () => {
	it("returns a single fragment for a simple key", () => {
		expect(getKeyPathFragments("foo")).toEqual(["foo"]);
	});

	it("splits on dots", () => {
		expect(getKeyPathFragments("foo.bar.baz")).toEqual(["foo", "bar", "baz"]);
	});

	it("trims whitespace around fragments", () => {
		expect(getKeyPathFragments("foo . bar . baz")).toEqual([
			"foo",
			"bar",
			"baz",
		]);
	});

	it("throws on empty segments", () => {
		expectToThrowDrizzlidbError(
			() => getKeyPathFragments("foo..bar"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
		expectToThrowDrizzlidbError(
			() => getKeyPathFragments(".foo"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
		expectToThrowDrizzlidbError(
			() => getKeyPathFragments("foo."),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("throws when a segment starts with a number", () => {
		expectToThrowDrizzlidbError(
			() => getKeyPathFragments("foo.0bar"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
		expectToThrowDrizzlidbError(
			() => getKeyPathFragments("1foo"),
			DrizzlidbErrorCodeEnum.InvalidSchema,
		);
	});

	it("allows segments that start with letters or underscores", () => {
		expect(getKeyPathFragments("_private")).toEqual(["_private"]);
		expect(getKeyPathFragments("a_b.c_d")).toEqual(["a_b", "c_d"]);
		expect(getKeyPathFragments("foo.bar1")).toEqual(["foo", "bar1"]);
	});
});

describe(normalizeKeyPath.name, () => {
	it("returns the same key for a simple path", () => {
		expect(normalizeKeyPath("foo")).toBe("foo");
	});

	it("normalizes whitespace and joins fragments", () => {
		expect(normalizeKeyPath("foo . bar . baz")).toBe("foo.bar.baz");
	});

	it("throws on invalid paths", () => {
		expect(() => normalizeKeyPath("foo..bar")).toThrow();
		expect(() => normalizeKeyPath(".foo")).toThrow();
		expect(() => normalizeKeyPath("0foo")).toThrow();
	});
});

describe(getDifferenceOfSortableValues.name, () => {
	it("returns elements in a not present in any other group", () => {
		const a = [1, 2, 3];
		const b = [2, 3, 4];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([1]);
	});

	it("returns all of a when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([1, 2]);
	});

	it("returns empty when all elements overlap", () => {
		const a = [1, 2];
		const b = [2, 1];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2, 3, 4];
		const b = [1, 2];
		const c = [3, 4, 5];
		expect(getDifferenceOfSortableValues(a, b, c)).toEqual([]);
	});

	it("works with string keys", () => {
		const a = ["a", "b", "c"];
		const b = ["b", "c", "d"];
		expect(getDifferenceOfSortableValues(a, b)).toEqual(["a"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d2];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([d1]);
	});

	it("works with array keys", () => {
		const a = [[1, 2], [3]];
		const b = [[1, 2], [4]];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([[3]]);
	});

	it("works with buffer keys", () => {
		const buf1 = new Uint8Array([1, 2]).buffer;
		const buf2 = new Uint8Array([3, 4]).buffer;
		const a = [buf1];
		const b = [buf2];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([buf1]);
	});

	it("returns empty when a is empty", () => {
		const a: number[] = [];
		const b = [1, 2];
		expect(getDifferenceOfSortableValues(a, b)).toEqual([]);
	});
});

describe(getIntersectionOfSortableValues.name, () => {
	it("returns elements common to all groups", () => {
		const a = [1, 2, 3];
		const b = [2, 3, 4];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([2, 3]);
	});

	it("returns empty when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([]);
	});

	it("returns all of a when it is a subset of all others", () => {
		const a = [1, 2];
		const b = [1, 2, 3, 4];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([1, 2]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2, 3];
		const b = [1, 2];
		const c = [1, 2, 4];
		expect(getIntersectionOfSortableValues(a, b, c)).toEqual([1, 2]);
	});

	it("works with string keys", () => {
		const a = ["a", "b"];
		const b = ["b", "c"];
		expect(getIntersectionOfSortableValues(a, b)).toEqual(["b"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d1, d2];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([d1]);
	});

	it("works with array keys", () => {
		const a = [[1, 2], [3]];
		const b = [[1, 2], [4]];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([[1, 2]]);
	});

	it("works with buffer keys", () => {
		const buf = new Uint8Array([1, 2]).buffer;
		const bufCopy = new Uint8Array([1, 2]).buffer;
		const a = [buf];
		const b = [bufCopy];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([buf]);
	});

	it("returns empty when a is empty", () => {
		const a: number[] = [];
		const b = [1, 2];
		expect(getIntersectionOfSortableValues(a, b)).toEqual([]);
	});
});

describe(getUnionOfSortableValues.name, () => {
	it("returns all unique elements from all groups", () => {
		const a = [1, 2];
		const b = [2, 3];
		expect(getUnionOfSortableValues(a, b)).toEqual([1, 2, 3]);
	});

	it("returns all elements when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getUnionOfSortableValues(a, b)).toEqual([1, 2, 3, 4]);
	});

	it("returns all elements when they are identical", () => {
		const a = [1, 2];
		const b = [1, 2];
		expect(getUnionOfSortableValues(a, b)).toEqual([1, 2]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2];
		const b = [2, 3];
		const c = [3, 4];
		expect(getUnionOfSortableValues(a, b, c)).toEqual([1, 2, 3, 4]);
	});

	it("works with string keys", () => {
		const a = ["a", "b"];
		const b = ["b", "c"];
		expect(getUnionOfSortableValues(a, b)).toEqual(["a", "b", "c"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d2];
		expect(getUnionOfSortableValues(a, b)).toEqual([d1, d2]);
	});

	it("works with array keys", () => {
		const a = [[1]];
		const b = [[2]];
		expect(getUnionOfSortableValues(a, b)).toEqual([[1], [2]]);
	});

	it("works with buffer keys", () => {
		const buf1 = new Uint8Array([1]).buffer;
		const buf2 = new Uint8Array([2]).buffer;
		const a = [buf1];
		const b = [buf2];
		expect(getUnionOfSortableValues(a, b)).toEqual([buf1, buf2]);
	});

	it("returns elements from a when others is empty", () => {
		const a = [1, 2, 3];
		expect(getUnionOfSortableValues(a)).toEqual([1, 2, 3]);
	});

	it("returns empty when all inputs are empty", () => {
		expect(getUnionOfSortableValues([])).toEqual([]);
		expect(getUnionOfSortableValues([], [])).toEqual([]);
	});
});

describe(dedupeSortableValues.name, () => {
	it("returns the array unchanged when there are no duplicates", () => {
		expect(dedupeSortableValues([1, 2, 3])).toEqual([1, 2, 3]);
	});

	it("removes duplicate numeric keys", () => {
		expect(dedupeSortableValues([1, 2, 1, 3, 2])).toEqual([1, 2, 3]);
	});

	it("removes duplicate string keys", () => {
		expect(dedupeSortableValues(["a", "b", "a", "c", "b"])).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	it("preserves the order of first occurrences", () => {
		expect(dedupeSortableValues([3, 1, 2, 1, 3])).toEqual([3, 1, 2]);
	});

	it("returns an empty array when given an empty array", () => {
		expect(dedupeSortableValues([])).toEqual([]);
	});

	it("returns a single element when all entries are duplicates", () => {
		expect(dedupeSortableValues([1, 1, 1])).toEqual([1]);
	});

	it("dedupes date keys by value", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		expect(dedupeSortableValues([d1, d2, d1, new Date(2)])).toEqual([d1, d2]);
	});

	it("dedupes array keys structurally", () => {
		expect(dedupeSortableValues([[1, 2], [1, 2], [3]])).toEqual([[1, 2], [3]]);
	});

	it("dedupes nested array keys structurally", () => {
		expect(
			dedupeSortableValues([
				[1, [2]],
				[1, [2]],
				[1, [3]],
			]),
		).toEqual([
			[1, [2]],
			[1, [3]],
		]);
	});

	it("dedupes buffer keys by content", () => {
		const buf1 = new Uint8Array([1, 2]).buffer;
		const buf2 = new Uint8Array([3, 4]).buffer;
		const buf1Copy = new Uint8Array([1, 2]).buffer;
		expect(dedupeSortableValues([buf1, buf2, buf1Copy])).toEqual([buf1, buf2]);
	});

	it("dedupes typed array keys by content", () => {
		const ta1 = new Uint8Array([1, 2, 3]);
		const ta1Copy = new Uint8Array([1, 2, 3]);
		const ta2 = new Uint8Array([4, 5]);
		expect(dedupeSortableValues([ta1, ta1Copy, ta2])).toEqual([ta1, ta2]);
	});

	it("dedupes mixed key types", () => {
		const buf = new Uint8Array([1]).buffer;
		const date = new Date(1);
		const input = [1, "1", 1, "1", date, date, buf, buf];
		expect(dedupeSortableValues(input)).toEqual([1, "1", date, buf]);
	});
});
describe(getAdapterSortableValueType.name, () => {
	it("identifies booleans", () => {
		expect(getAdapterSortableValueType(true)).toBe(ColumnTypeEnum.Boolean);
		expect(getAdapterSortableValueType(false)).toBe(ColumnTypeEnum.Boolean);
	});

	it("identifies bigints", () => {
		expect(getAdapterSortableValueType(0n)).toBe(ColumnTypeEnum.Bigint);
		expect(getAdapterSortableValueType(-1n)).toBe(ColumnTypeEnum.Bigint);
		expect(getAdapterSortableValueType(1n)).toBe(ColumnTypeEnum.Bigint);
		// Precision ceiling of number must not matter for bigint typing
		expect(getAdapterSortableValueType(2n ** 1000n)).toBe(
			ColumnTypeEnum.Bigint,
		);
		expect(getAdapterSortableValueType(9_999_999_999_999_999_999n)).toBe(
			ColumnTypeEnum.Bigint,
		);
	});

	it("delegates AdapterValidKey types to getAdapterKeyType", () => {
		// One spot-check per ValidKey category
		expect(getAdapterSortableValueType("x")).toBe(ColumnTypeEnum.String);
		expect(getAdapterSortableValueType(1)).toBe(ColumnTypeEnum.Number);
		expect(getAdapterSortableValueType(new Date(0))).toBe(ColumnTypeEnum.Date);
		expect(getAdapterSortableValueType(new ArrayBuffer(0))).toBe(
			ColumnTypeEnum.Bytes,
		);
		expect(getAdapterSortableValueType(new Uint8Array())).toBe(
			ColumnTypeEnum.Bytes,
		);
		expect(getAdapterSortableValueType([])).toBe(ColumnTypeEnum.Array);
		expect(getAdapterSortableValueType([1, ["a"]])).toBe(ColumnTypeEnum.Array);
	});

	it("returns null for NaN (not a valid numeric key)", () => {
		expect(getAdapterSortableValueType(Number.NaN)).toBeNull();
	});

	it("delegates arrays containing invalid element to null", () => {
		// bool/bigint are not AdapterValidKey, so arrays holding them aren't valid
		// key arrays according to the strict key checker
		expect(getAdapterSortableValueType([1, true])).toBeNull();
		expect(getAdapterSortableValueType([1, 2n])).toBeNull();
		expect(getAdapterSortableValueType([1, null])).toBeNull();
	});

	it("returns null for unsupported types", () => {
		expect(getAdapterSortableValueType(null)).toBeNull();
		expect(getAdapterSortableValueType(undefined)).toBeNull();
		expect(getAdapterSortableValueType({})).toBeNull();
		expect(getAdapterSortableValueType(new Set())).toBeNull();
		expect(getAdapterSortableValueType(new Map())).toBeNull();
		expect(getAdapterSortableValueType(new Blob([]))).toBeNull();
		expect(getAdapterSortableValueType(Symbol())).toBeNull();
		expect(getAdapterSortableValueType(() => 0)).toBeNull();
	});

	it("returns null for boxed primitives", () => {
		// Boxed primitives are not sortable values; consistency with IDB's no-boxed-key rule.
		expect(getAdapterSortableValueType(Object(true))).toBeNull();
		expect(getAdapterSortableValueType(Object(false))).toBeNull();
		expect(getAdapterSortableValueType(Object(5n))).toBeNull();
	});

	it("agrees with getAdapterKeyType for all AdapterValidKey inputs", () => {
		const keys = [
			1,
			-0,
			"a",
			new Date(1),
			new ArrayBuffer(1),
			new Uint8Array([1]),
			[],
			[1, [2, new Date(0)]],
		];
		for (const k of keys) {
			expect(getAdapterSortableValueType(k)).toBe(getAdapterKeyType(k));
		}
	});
});

describe(isSortableAdapterValue.name, () => {
	it("returns true for sortable values", () => {
		expect(isSortableAdapterValue(1)).toBeTrue();
		expect(isSortableAdapterValue("x")).toBeTrue();
		expect(isSortableAdapterValue(new Date(0))).toBeTrue();
		expect(isSortableAdapterValue(new Uint8Array())).toBeTrue();
		expect(isSortableAdapterValue([])).toBeTrue();
		expect(isSortableAdapterValue(true)).toBeTrue();
		expect(isSortableAdapterValue(false)).toBeTrue();
		expect(isSortableAdapterValue(5n)).toBeTrue();
		expect(isSortableAdapterValue(0n)).toBeTrue();
	});

	it("returns false for non-sortable values", () => {
		expect(isSortableAdapterValue(null)).toBeFalse();
		expect(isSortableAdapterValue(undefined)).toBeFalse();
		expect(isSortableAdapterValue(Number.NaN)).toBeFalse();
		expect(isSortableAdapterValue({})).toBeFalse();
		expect(isSortableAdapterValue(new Set())).toBeFalse();
		expect(isSortableAdapterValue(new Blob([]))).toBeFalse();
		expect(isSortableAdapterValue(Symbol())).toBeFalse();
		expect(isSortableAdapterValue(() => 0)).toBeFalse();
	});

	it("returns false for arrays containing non-sortable elements", () => {
		expect(isSortableAdapterValue([1, {}])).toBeFalse();
		expect(isSortableAdapterValue([1, null])).toBeFalse();
		expect(isSortableAdapterValue([1, new Blob([])])).toBeFalse();
	});
});

describe(getIdFromAdapterSortableValue.name, () => {
	it("produces type-discriminated ids for booleans", () => {
		expect(getIdFromAdapterSortableValue(true)).toBe("boolean:true");
		expect(getIdFromAdapterSortableValue(false)).toBe("boolean:false");
	});

	it("produces type-discriminated ids for bigints at full precision", () => {
		expect(getIdFromAdapterSortableValue(0n)).toBe("bigint:0");
		expect(getIdFromAdapterSortableValue(-1n)).toBe("bigint:-1");
		// Must not truncate through Number coercion
		expect(getIdFromAdapterSortableValue(9_999_999_999_999_999_999n)).toBe(
			"bigint:9999999999999999999",
		);
		expect(getIdFromAdapterSortableValue(-(2n ** 100n))).toBe(
			`bigint:-${2n ** 100n}`,
		);
	});

	it("delegates AdapterValidKey ids to getIdFromAdapterKey", () => {
		// One spot-check per ValidKey category
		expect(getIdFromAdapterSortableValue("abc")).toBe(
			getIdFromAdapterKey("abc"),
		);
		expect(getIdFromAdapterSortableValue(42)).toBe(getIdFromAdapterKey(42));

		const d = new Date(12345);
		expect(getIdFromAdapterSortableValue(d)).toBe(getIdFromAdapterKey(d));

		const buf = new Uint8Array([1, 2, 3]).buffer;
		expect(getIdFromAdapterSortableValue(buf)).toBe(getIdFromAdapterKey(buf));

		expect(getIdFromAdapterSortableValue([1, [2]])).toBe(
			getIdFromAdapterKey([1, [2]]),
		);
	});

	it("booleans never collide with numeric ids", () => {
		// Central design property: false must not be confused with 0, true with 1
		expect(getIdFromAdapterSortableValue(false)).not.toBe(
			getIdFromAdapterKey(0),
		);
		expect(getIdFromAdapterSortableValue(true)).not.toBe(
			getIdFromAdapterKey(1),
		);
		expect(getIdFromAdapterSortableValue(false)).not.toBe(
			getIdFromAdapterKey(-0),
		);
	});

	it("bigints never collide with numeric ids", () => {
		expect(getIdFromAdapterSortableValue(0n)).not.toBe(getIdFromAdapterKey(0));
		expect(getIdFromAdapterSortableValue(1n)).not.toBe(getIdFromAdapterKey(1));
		// A bigint whose value fits in number still must not collide
		expect(getIdFromAdapterSortableValue(42n)).not.toBe(
			getIdFromAdapterKey(42),
		);
	});

	it("is stable (reflexive) for repeated calls", () => {
		const values = [true, false, 0n, -5n, 1n] as const;
		for (const v of values) {
			expect(getIdFromAdapterSortableValue(v)).toBe(
				getIdFromAdapterSortableValue(v),
			);
		}
	});

	it("throws on unknown types", () => {
		const bad = { x: 1 };
		expectToThrowDrizzlidbError(
			() => getIdFromAdapterSortableValue(bad as never),
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});
