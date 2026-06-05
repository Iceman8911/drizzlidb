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
	it("should return `true` for valid values", () => {
		expect(isValueDirectlyIndexableInAdapter(1)).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter("1")).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new Date(1))).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new ArrayBuffer(1))).toBeTrue();
		expect(isValueDirectlyIndexableInAdapter(new Uint8Array([1]))).toBeTrue();
		expect(
			isValueDirectlyIndexableInAdapter([
				1,
				"1",
				new Date(1),
				new ArrayBuffer(1),
				new Uint8Array([1]),
			]),
		).toBeTrue();
	});

	it("should return `false` for non-valid values", () => {
		expect(isValueDirectlyIndexableInAdapter(null)).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(undefined)).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter({ foo: "foo" })).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(new Blob([]))).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter(new Set())).toBeFalse();
	});

	it("should reject nested arrays (arrays of arrays)", () => {
		expect(isValueDirectlyIndexableInAdapter([[1]])).toBeFalse();
		expect(isValueDirectlyIndexableInAdapter([1, [2]])).toBeFalse();
	});

	it("should accept typed arrays with non-zero byteOffset", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);
		expect(isValueDirectlyIndexableInAdapter(view)).toBeTrue();
	});
});

describe(getIdFromDirectlyIndexableAdapterValue.name, () => {
	it("derives ids for primitives and binary types", () => {
		expect(getIdFromDirectlyIndexableAdapterValue("abc")).toBe("string:abc");
		expect(getIdFromDirectlyIndexableAdapterValue(42)).toBe("number:42");

		const d = new Date(12345);
		expect(getIdFromDirectlyIndexableAdapterValue(d)).toBe(
			`date:${d.getTime()}`,
		);

		const buf = new ArrayBuffer(8);
		expect(getIdFromDirectlyIndexableAdapterValue(buf)).toBe("buffer:8");

		const ta = new Uint16Array([1, 2]);
		expect(getIdFromDirectlyIndexableAdapterValue(ta)).toBe(
			`typedArray:${ta.byteLength}:${ta.byteOffset}`,
		);
	});

	it("derives ids for arrays and nested arrays", () => {
		const arr = [1, "a", new Date(1)];
		const expected = `array:[number:1,string:a,date:${new Date(1).getTime()}]`;
		expect(getIdFromDirectlyIndexableAdapterValue(arr)).toBe(expected);

		const nested = [[1], 2];
		const expectedNested = `array:[array:[number:1],number:2]`;
		expect(getIdFromDirectlyIndexableAdapterValue(nested)).toBe(expectedNested);
	});

	it("derives ids for typed-array views with byteOffset", () => {
		const buffer = new ArrayBuffer(4);
		const view = new Uint8Array(buffer, 1, 2);
		expect(getIdFromDirectlyIndexableAdapterValue(view)).toBe(
			`typedArray:${view.byteLength}:${view.byteOffset}`,
		);
	});

	it("throws a DrizzlidbError for unknown runtime types", () => {
		const bad = { not: "indexable" };
		expectToThrowDrizzlidbError(
			() => getIdFromDirectlyIndexableAdapterValue(bad as never),
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});
