import { describe, expect, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { getIdFromAdapterKey, isValidAdapterKey } from "./util";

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
