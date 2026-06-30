import { describe, expect, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "@repo/error";
import { expectToThrowDrizzlidbError } from "@repo/error/test";
import {
	dedupeAdapterKeys,
	getDifferenceOfAdapterKeys,
	getIdFromAdapterKey,
	getIntersectionOfAdapterKeys,
	getKeyPathFragments,
	getUnionOfAdapterKeys,
	getValueAtKeyPathInObject,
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

describe(getDifferenceOfAdapterKeys.name, () => {
	it("returns elements in a not present in any other group", () => {
		const a = [1, 2, 3];
		const b = [2, 3, 4];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([1]);
	});

	it("returns all of a when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([1, 2]);
	});

	it("returns empty when all elements overlap", () => {
		const a = [1, 2];
		const b = [2, 1];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2, 3, 4];
		const b = [1, 2];
		const c = [3, 4, 5];
		expect(getDifferenceOfAdapterKeys(a, b, c)).toEqual([]);
	});

	it("works with string keys", () => {
		const a = ["a", "b", "c"];
		const b = ["b", "c", "d"];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual(["a"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d2];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([d1]);
	});

	it("works with array keys", () => {
		const a = [[1, 2], [3]];
		const b = [[1, 2], [4]];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([[3]]);
	});

	it("works with buffer keys", () => {
		const buf1 = new Uint8Array([1, 2]).buffer;
		const buf2 = new Uint8Array([3, 4]).buffer;
		const a = [buf1];
		const b = [buf2];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([buf1]);
	});

	it("returns empty when a is empty", () => {
		const a: number[] = [];
		const b = [1, 2];
		expect(getDifferenceOfAdapterKeys(a, b)).toEqual([]);
	});
});

describe(getIntersectionOfAdapterKeys.name, () => {
	it("returns elements common to all groups", () => {
		const a = [1, 2, 3];
		const b = [2, 3, 4];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([2, 3]);
	});

	it("returns empty when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([]);
	});

	it("returns all of a when it is a subset of all others", () => {
		const a = [1, 2];
		const b = [1, 2, 3, 4];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([1, 2]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2, 3];
		const b = [1, 2];
		const c = [1, 2, 4];
		expect(getIntersectionOfAdapterKeys(a, b, c)).toEqual([1, 2]);
	});

	it("works with string keys", () => {
		const a = ["a", "b"];
		const b = ["b", "c"];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual(["b"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d1, d2];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([d1]);
	});

	it("works with array keys", () => {
		const a = [[1, 2], [3]];
		const b = [[1, 2], [4]];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([[1, 2]]);
	});

	it("works with buffer keys", () => {
		const buf = new Uint8Array([1, 2]).buffer;
		const bufCopy = new Uint8Array([1, 2]).buffer;
		const a = [buf];
		const b = [bufCopy];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([buf]);
	});

	it("returns empty when a is empty", () => {
		const a: number[] = [];
		const b = [1, 2];
		expect(getIntersectionOfAdapterKeys(a, b)).toEqual([]);
	});
});

describe(getUnionOfAdapterKeys.name, () => {
	it("returns all unique elements from all groups", () => {
		const a = [1, 2];
		const b = [2, 3];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([1, 2, 3]);
	});

	it("returns all elements when there is no overlap", () => {
		const a = [1, 2];
		const b = [3, 4];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([1, 2, 3, 4]);
	});

	it("returns all elements when they are identical", () => {
		const a = [1, 2];
		const b = [1, 2];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([1, 2]);
	});

	it("handles multiple other groups", () => {
		const a = [1, 2];
		const b = [2, 3];
		const c = [3, 4];
		expect(getUnionOfAdapterKeys(a, b, c)).toEqual([1, 2, 3, 4]);
	});

	it("works with string keys", () => {
		const a = ["a", "b"];
		const b = ["b", "c"];
		expect(getUnionOfAdapterKeys(a, b)).toEqual(["a", "b", "c"]);
	});

	it("works with date keys", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		const a = [d1];
		const b = [d2];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([d1, d2]);
	});

	it("works with array keys", () => {
		const a = [[1]];
		const b = [[2]];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([[1], [2]]);
	});

	it("works with buffer keys", () => {
		const buf1 = new Uint8Array([1]).buffer;
		const buf2 = new Uint8Array([2]).buffer;
		const a = [buf1];
		const b = [buf2];
		expect(getUnionOfAdapterKeys(a, b)).toEqual([buf1, buf2]);
	});

	it("returns elements from a when others is empty", () => {
		const a = [1, 2, 3];
		expect(getUnionOfAdapterKeys(a)).toEqual([1, 2, 3]);
	});

	it("returns empty when all inputs are empty", () => {
		expect(getUnionOfAdapterKeys([])).toEqual([]);
		expect(getUnionOfAdapterKeys([], [])).toEqual([]);
	});
});

describe(dedupeAdapterKeys.name, () => {
	it("returns the array unchanged when there are no duplicates", () => {
		expect(dedupeAdapterKeys([1, 2, 3])).toEqual([1, 2, 3]);
	});

	it("removes duplicate numeric keys", () => {
		expect(dedupeAdapterKeys([1, 2, 1, 3, 2])).toEqual([1, 2, 3]);
	});

	it("removes duplicate string keys", () => {
		expect(dedupeAdapterKeys(["a", "b", "a", "c", "b"])).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	it("preserves the order of first occurrences", () => {
		expect(dedupeAdapterKeys([3, 1, 2, 1, 3])).toEqual([3, 1, 2]);
	});

	it("returns an empty array when given an empty array", () => {
		expect(dedupeAdapterKeys([])).toEqual([]);
	});

	it("returns a single element when all entries are duplicates", () => {
		expect(dedupeAdapterKeys([1, 1, 1])).toEqual([1]);
	});

	it("dedupes date keys by value", () => {
		const d1 = new Date(1);
		const d2 = new Date(2);
		expect(dedupeAdapterKeys([d1, d2, d1, new Date(2)])).toEqual([d1, d2]);
	});

	it("dedupes array keys structurally", () => {
		expect(dedupeAdapterKeys([[1, 2], [1, 2], [3]])).toEqual([[1, 2], [3]]);
	});

	it("dedupes nested array keys structurally", () => {
		expect(
			dedupeAdapterKeys([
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
		expect(dedupeAdapterKeys([buf1, buf2, buf1Copy])).toEqual([buf1, buf2]);
	});

	it("dedupes typed array keys by content", () => {
		const ta1 = new Uint8Array([1, 2, 3]);
		const ta1Copy = new Uint8Array([1, 2, 3]);
		const ta2 = new Uint8Array([4, 5]);
		expect(dedupeAdapterKeys([ta1, ta1Copy, ta2])).toEqual([ta1, ta2]);
	});

	it("dedupes mixed key types", () => {
		const buf = new Uint8Array([1]).buffer;
		const date = new Date(1);
		const input = [1, "1", 1, "1", date, date, buf, buf];
		expect(dedupeAdapterKeys(input)).toEqual([1, "1", date, buf]);
	});
});
