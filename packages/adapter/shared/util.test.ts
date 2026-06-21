import { describe, expect, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import {
	getIdFromAdapterKey,
	getValueAtPathInObject,
	isValidAdapterKey,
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

	it("buffers and typed arrays", () => {
		const buf = new ArrayBuffer(8);
		expect(getIdFromAdapterKey(buf)).toBe("buffer:8");

		const ta = new Uint16Array([1, 2]);
		expect(getIdFromAdapterKey(ta)).toBe(
			`typedArray:${ta.byteLength}:${ta.byteOffset}`,
		);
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

		expect(getIdFromAdapterKey(view)).toBe(
			`typedArray:${view.byteLength}:${view.byteOffset}`,
		);
	});

	it("throws on unknown types", () => {
		const bad = { x: 1 };

		expectToThrowDrizzlidbError(
			() => getIdFromAdapterKey(bad as never),
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});

describe(getValueAtPathInObject.name, () => {
	it("returns undefined for null or undefined obj", () => {
		expect(getValueAtPathInObject(null, "foo")).toBeUndefined();
		expect(getValueAtPathInObject(undefined, "foo")).toBeUndefined();
	});

	it("returns undefined for non-object obj", () => {
		expect(getValueAtPathInObject(42, "foo")).toBeUndefined();
		expect(getValueAtPathInObject("str", "foo")).toBeUndefined();
		expect(getValueAtPathInObject(true, "foo")).toBeUndefined();
	});

	it("returns the value for a single-level key", () => {
		const obj = { id: 42, name: "test" };
		expect(getValueAtPathInObject(obj, "id")).toBe(42);
		expect(getValueAtPathInObject(obj, "name")).toBe("test");
	});

	it("returns undefined for a missing key", () => {
		const obj = { id: 42 };
		expect(getValueAtPathInObject(obj, "missing")).toBeUndefined();
	});

	it("traverses nested objects with dot notation", () => {
		const obj = { user: { profile: { id: 1 } } };
		expect(getValueAtPathInObject(obj, "user")).toEqual({ profile: { id: 1 } });
		expect(getValueAtPathInObject(obj, "user.profile")).toEqual({ id: 1 });
		expect(getValueAtPathInObject(obj, "user.profile.id")).toBe(1);
	});

	it("returns undefined when an intermediate key is missing", () => {
		const obj = { user: { profile: { id: 1 } } };
		expect(getValueAtPathInObject(obj, "user.missing.id")).toBeUndefined();
		expect(getValueAtPathInObject(obj, "missing.profile.id")).toBeUndefined();
	});

	it("returns the value when the path ends at an object", () => {
		const obj = { a: { b: { c: 1 } } };
		expect(getValueAtPathInObject(obj, "a")).toEqual({ b: { c: 1 } });
		expect(getValueAtPathInObject(obj, "a.b")).toEqual({ c: 1 });
	});

	it("returns undefined for empty path string", () => {
		const obj = { foo: "bar" };
		expect(getValueAtPathInObject(obj, "")).toBeUndefined();
	});

	it("returns nested primitives", () => {
		const obj = { a: { b: "hello", c: true, d: null, e: 3.14 } };
		expect(getValueAtPathInObject(obj, "a.b")).toBe("hello");
		expect(getValueAtPathInObject(obj, "a.c")).toBeTrue();
		expect(getValueAtPathInObject(obj, "a.d")).toBeNull();
		expect(getValueAtPathInObject(obj, "a.e")).toBe(3.14);
	});

	it("returns undefined for path through a primitive", () => {
		const obj = { a: { b: "hello" } };
		expect(getValueAtPathInObject(obj, "a.b.c")).toBeUndefined();
	});

	it("handles arrays inside objects", () => {
		const obj = { items: [1, 2, 3] };
		expect(getValueAtPathInObject(obj, "items")).toEqual([1, 2, 3]);
	});
});
