import { describe, expect, it } from "bun:test";
import { getStableFunctionString, getStableStringId } from "./serialize";

const assertUniqueStrings = (...values: string[]) => {
	expect(new Set(values).size).toBe(values.length);
};

const assertUniqueIds = (...values: unknown[]) => {
	assertUniqueStrings(...values.map(getStableStringId));
};

describe(getStableFunctionString, () => {
	it("produces the same string for semantically equivalent functions", () => {
		const fn = () => {};

		expect(getStableFunctionString(fn)).toBe(getStableFunctionString(fn));
		expect(getStableFunctionString(() => {})).toBe(
			getStableFunctionString(() => {}),
		);
		expect(getStableFunctionString((a: number, b: number) => a + b)).toBe(
			getStableFunctionString((a: number, b: number) => a + b),
		);
	});

	it("it produces differing strings for semantically different functions*", () => {
		assertUniqueStrings(
			getStableFunctionString(() => {}),
			getStableFunctionString((a: number) => a),
			getStableFunctionString((a: number, b: number) => a + b),
			getStableFunctionString((a: number, b: number, c: number) => a + b + c),
		);
	});
});

describe(getStableStringId, () => {
	it("serializes nullish and primitive values without clashing", () => {
		assertUniqueIds(
			null,
			undefined,
			"hello",
			42,
			NaN,
			Infinity,
			-Infinity,
			12n,
			true,
			false,
			Symbol("token"),
			Symbol(),
		);
	});

	it("serializes functions through the stable function string", () => {
		const zeroArg = () => {};
		const oneArg = (value: number) => value;

		expect(getStableStringId(zeroArg)).toBe(getStableStringId(zeroArg));
		expect(getStableStringId(oneArg)).toBe(getStableStringId(oneArg));
		expect(getStableStringId(zeroArg)).not.toBe(getStableStringId(oneArg));
	});

	it("serializes regular expressions and dates", () => {
		assertUniqueIds(
			/ab+c/gi,
			new Date(0),
			new Date(Date.UTC(2020, 0, 2, 3, 4, 5, 678)),
		);
	});

	it("serializes binary views with the expected stable format", () => {
		assertUniqueIds(
			new Uint8Array([1, 2, 255]).buffer,
			new DataView(new ArrayBuffer(8), 2, 4),
			new Uint8Array([1, 2, 3]),
			new Uint16Array([1, 2, 300]),
		);
	});

	it("serializes arrays, including holes and self references", () => {
		const denseArray = [1, "a", false];

		const sparseArray = [1, 2, 3];
		delete sparseArray[1];

		assertUniqueIds(denseArray, sparseArray);

		const selfReferentialArray: unknown[] = [];
		selfReferentialArray.push(selfReferentialArray);

		expect(getStableStringId(selfReferentialArray)).toBe(
			getStableStringId(selfReferentialArray),
		);
		expect(getStableStringId(selfReferentialArray)).not.toBe(
			getStableStringId(denseArray),
		);
	});

	it("serializes sets and maps in insertion order", () => {
		const orderedSet = new Set<unknown>();
		orderedSet.add("first");
		orderedSet.add("second");
		const reorderedSet = new Set<unknown>(["second", "first"]);

		const map = new Map<unknown, unknown>([
			["alpha", 1],
			[2, "beta"],
		]);

		assertUniqueIds(new Set([1, "a", false]), orderedSet, reorderedSet, map);
		expect(getStableStringId(orderedSet)).not.toBe(
			getStableStringId(reorderedSet),
		);
	});

	it("serializes recursive sets and maps without recursing forever", () => {
		const recursiveSet = new Set<unknown>();
		recursiveSet.add(recursiveSet);

		expect(getStableStringId(recursiveSet)).toBe(
			getStableStringId(recursiveSet),
		);

		const recursiveMap = new Map<unknown, unknown>();
		recursiveMap.set(recursiveMap, recursiveMap);

		expect(getStableStringId(recursiveMap)).toBe(
			getStableStringId(recursiveMap),
		);
		expect(getStableStringId(recursiveSet)).not.toBe(
			getStableStringId(recursiveMap),
		);
	});

	it("serializes plain objects deterministically regardless of insertion order", () => {
		const first = { a: { inner: true }, z: 3 };
		const second = { a: { inner: true }, z: 3 };

		expect(getStableStringId(first)).toBe(getStableStringId(second));
		expect(getStableStringId(first)).not.toBe(
			getStableStringId({ a: 1, b: 2 }),
		);
	});

	it("serializes object self references with the circular placeholder", () => {
		const selfReferentialObject: { a: number; self?: unknown } = {
			a: 2,
		};
		selfReferentialObject.self = selfReferentialObject;

		expect(getStableStringId(selfReferentialObject)).toBe(
			getStableStringId(selfReferentialObject),
		);
		expect(getStableStringId(selfReferentialObject)).not.toBe(
			getStableStringId({ a: 2 }),
		);
	});

	it("serializes mutually recursive objects deterministically", () => {
		const left: { name: string; next?: unknown } = { name: "left" };
		const right: { name: string; next?: unknown } = { name: "right" };

		left.next = right;
		right.next = left;

		expect(getStableStringId(left)).not.toBe(getStableStringId(right));
		expect(getStableStringId(left)).toBe(getStableStringId(left));
		expect(getStableStringId(right)).toBe(getStableStringId(right));
	});

	it("includes symbol keys in object serialization", () => {
		const symbolKey = Symbol("alpha");
		const record: { a: number; [key: symbol]: unknown } = { a: 1 };
		record[symbolKey] = 2;

		expect(getStableStringId(record)).not.toBe(getStableStringId({ a: 1 }));
		assertUniqueIds(record, { a: 1, b: 2 });
	});

	it("keeps the same identifier across repeated calls and equivalent values", () => {
		const value = {
			a: [1, 2, 3],
			b: new Set(["x", "y"]),
		};

		const first = getStableStringId(value);
		const second = getStableStringId(value);
		const third = getStableStringId({
			a: [1, 2, 3],
			b: new Set(["x", "y"]),
		});

		expect(first).toBe(second);
		expect(first).toBe(third);
		assertUniqueStrings(
			first,
			getStableStringId({ a: [1, 2, 3], b: new Set(["x", "z"]) }),
		);
	});
});
