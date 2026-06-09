import { describe, expect, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import {
	getIdFromDirectlyIndexableAdapterValue,
	isValueDirectlyIndexableInAdapter,
} from "./util";

describe(isValueDirectlyIndexableInAdapter.name, () => {
	it("valid primitives and binary types", () => {
		expect(isValueDirectlyIndexableInAdapter(1)).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter("1")).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new Date(1))).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new ArrayBuffer(1))).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new Uint8Array([1]))).toBeTrue();
	});

	it("invalid values", () => {
		expect(isValueDirectlyIndexableInAdapter(null)).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(undefined)).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter({})).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(new Set())).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(new Blob([]))).toBeFalse();
	});

	it("arrays including nested arrays", () => {
		expect(isValueDirectlyIndexableInAdapter([])).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter([1, "x"])).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter([[1]])).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter([1, [2, [3]]])).toBeTrue();
	});

	it("rejects arrays containing invalid values", () => {
		expect(isValueDirectlyIndexableInAdapter([1, {}])).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter([1, null])).toBeFalse();
	});

	it("typed arrays with byteOffset", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);
		expect(isValueDirectlyIndexableInAdapter(view)).toBeTrue();
	});
});

describe(getIdFromDirectlyIndexableAdapterValue.name, () => {
	it("primitives", () => {
		expect(getIdFromDirectlyIndexableAdapterValue("abc")).toBe("string:abc");
		expect(getIdFromDirectlyIndexableAdapterValue(42)).toBe("number:42");
	});

	it("dates", () => {
		const d = new Date(12345);
		expect(getIdFromDirectlyIndexableAdapterValue(d)).toBe(
			`date:${d.getTime()}`,
		);
	});

	it("buffers and typed arrays", () => {
		const buf = new ArrayBuffer(8);
		expect(getIdFromDirectlyIndexableAdapterValue(buf)).toBe("buffer:8");

		const ta = new Uint16Array([1, 2]);
		expect(getIdFromDirectlyIndexableAdapterValue(ta)).toBe(
			`typedArray:${ta.byteLength}:${ta.byteOffset}`,
		);
	});

	it("arrays and nested arrays", () => {
		expect(getIdFromDirectlyIndexableAdapterValue([])).toBe("array:[]");

		expect(getIdFromDirectlyIndexableAdapterValue([1, "a"])).toBe(
			"array:[number:1,string:a]",
		);

		expect(getIdFromDirectlyIndexableAdapterValue([1, [2]])).toBe(
			"array:[number:1,array:[number:2]]",
		);

		expect(getIdFromDirectlyIndexableAdapterValue([1, [2, [3]]])).toBe(
			"array:[number:1,array:[number:2,array:[number:3]]]",
		);
	});

	it("typed array byteOffset correctness", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);

		expect(getIdFromDirectlyIndexableAdapterValue(view)).toBe(
			`typedArray:${view.byteLength}:${view.byteOffset}`,
		);
	});

	it("throws on unknown types", () => {
		const bad = { x: 1 };

		expectToThrowDrizzlidbError(
			() => getIdFromDirectlyIndexableAdapterValue(bad as never),
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});
