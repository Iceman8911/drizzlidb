/** biome-ignore-all lint/style/noNonNullAssertion: <Bounded checks prevent nullish pain> */
import { describe, expect, it } from "bun:test";
import { compareAdapterKeys } from "./comparison";
import "fake-indexeddb/auto";
import type { AdapterValidKey } from "./types/adapter";

describe(compareAdapterKeys, async () => {
	it("should compare numbers", () => {
		expect(compareAdapterKeys(1, 2)).toBe(-1);
		expect(compareAdapterKeys(-1, 0)).toBe(-1);
		expect(compareAdapterKeys(0, -0)).toBe(0);
		expect(compareAdapterKeys(42, 42)).toBe(0);
		// number edge cases supported by IDB keys
		expect(compareAdapterKeys(Number.POSITIVE_INFINITY, 1)).toBe(1);
		expect(compareAdapterKeys(Number.NEGATIVE_INFINITY, -1)).toBe(-1);
	});

	it("should compare strings", () => {
		expect(compareAdapterKeys("a", "b")).toBe(-1);
		expect(compareAdapterKeys("abc", "abc")).toBe(0);
		expect(compareAdapterKeys("", "")).toBe(0);
		expect(compareAdapterKeys("a", "A")).toBeGreaterThanOrEqual(-1);
		expect(compareAdapterKeys("aa", "aaa")).toBe(-1);
	});

	it("should compare dates", () => {
		const d1 = new Date(1000);
		const d2 = new Date(2000);
		expect(compareAdapterKeys(d1, d2)).toBe(-1);
		expect(compareAdapterKeys(d1, new Date(1000))).toBe(0);
		expect(compareAdapterKeys(new Date(0), new Date(0))).toBe(0);
		expect(compareAdapterKeys(new Date(-1000), new Date(0))).toBe(-1);
	});

	it("should compare buffers", () => {
		const b1 = new Uint8Array([1, 2, 3]).buffer;
		const b2 = new Uint8Array([1, 2, 4]).buffer;
		const b3 = new Uint8Array([1, 2, 3]).buffer;
		expect(compareAdapterKeys(b1, b2)).toBe(-1);
		expect(compareAdapterKeys(b1, b3)).toBe(0);
		const short = new Uint8Array([1, 2]).buffer;
		expect(compareAdapterKeys(short, b1)).toBe(-1);
		// equal byte contents across distinct ArrayBuffer instances
		const b1copy = new Uint8Array([1, 2, 3]).buffer;
		expect(compareAdapterKeys(b1, b1copy)).toBe(0);
		// empty buffers and prefix comparisons
		const empty = new Uint8Array([]).buffer;
		expect(compareAdapterKeys(empty, empty)).toBe(0);
		expect(compareAdapterKeys(empty, short)).toBe(-1);
		const longer = new Uint8Array([1, 2, 3, 0]).buffer;
		expect(compareAdapterKeys(b1, longer)).toBe(-1);
	});

	it("should compare typed arrays", () => {
		const typedArrayCtors = [
			Int8Array,
			Uint8Array,
			Uint8ClampedArray,
			Int16Array,
			Uint16Array,
			Int32Array,
			Uint32Array,
			Float32Array,
			Float64Array,
		];

		for (const Ctor of typedArrayCtors) {
			const a = new Ctor([1, 2]);
			const b = new Ctor([1, 3]);
			const aCopy = new Ctor([1, 2]);

			expect(compareAdapterKeys(a, b)).toBeLessThan(0);
			expect(compareAdapterKeys(a, aCopy)).toBe(0);
		}

		// Cross-view equality: same bytes, different ctor
		const buf = new Uint8Array([1, 2, 3]).buffer;
		expect(compareAdapterKeys(new Uint8Array(buf), new Int8Array(buf))).toBe(0);
	});

	it("should compare arrays of numbers, strings, dates, buffers, and typed arrays", () => {
		const arr1 = [1, "a", new Date(1), new Uint8Array([1])];
		const arr2 = [1, "a", new Date(2), new Uint8Array([1])];
		const arr3 = [1, "a", new Date(1), new Uint8Array([1])];
		expect(compareAdapterKeys(arr1, arr2)).toBe(-1);
		expect(compareAdapterKeys(arr1, arr3)).toBe(0);
		expect(compareAdapterKeys([], [])).toBe(0);
		expect(compareAdapterKeys([], [0])).toBe(-1);
		// deep nesting and prefix behaviour
		expect(compareAdapterKeys([[]], [[]])).toBe(0);
		expect(compareAdapterKeys([[1]], [[2]])).toBe(-1);
	});

	it("should compare combinations of numbers, strings, dates, buffers, typed arrays and other arrays", () => {
		const combo1 = [1, ["a", new Int8Array([1])], new Date(1)];
		const combo2 = [1, ["a", new Int8Array([2])], new Date(1)];
		const combo3 = [1, ["a", new Int8Array([1])], new Date(1)];
		expect(compareAdapterKeys(combo1, combo2)).toBe(-1);
		expect(compareAdapterKeys(combo1, combo3)).toBe(0);
		// mixed binary/typed-array element comparisons
		const mixed1 = [new Uint8Array([1]).buffer, new Int8Array([2])];
		const mixed2 = [new Uint8Array([1]).buffer, new Int8Array([3])];
		expect(compareAdapterKeys(mixed1, mixed2)).toBe(-1);

		// ArrayBuffer vs view parity
		const ab = new Uint8Array([5]).buffer;
		expect(compareAdapterKeys(ab, new Uint8Array(ab))).toBe(0);
	});

	const randomInt = (min: number, max: number) =>
		Math.floor(Math.random() * (max - min + 1)) + min;

	const randomString = () =>
		Array.from({ length: randomInt(0, 32) }, () =>
			String.fromCharCode(randomInt(32, 126)),
		).join("");

	const randomBuffer = () => {
		const bytes = new Uint8Array(randomInt(0, 32));

		for (let i = 0; i < bytes.length; i++) {
			bytes[i] = randomInt(0, 255);
		}

		return bytes.buffer;
	};

	const randomNumber = () => {
		const edgeCases = [
			Number.NEGATIVE_INFINITY,
			-Number.MAX_VALUE,
			-1,
			-0,
			0,
			1,
			Number.MAX_VALUE,
			Number.POSITIVE_INFINITY,
		];

		if (Math.random() < 0.3) {
			return edgeCases[randomInt(0, edgeCases.length - 1)]!;
		}

		return (Math.random() - 0.5) * 1_000_000_000_000;
	};

	const randomDate = () =>
		new Date(randomInt(-8_640_000_000_000_000, 8_640_000_000_000_000));

	const randomKey = (depth = 0): AdapterValidKey => {
		const generators: Array<() => AdapterValidKey> = [
			() => randomNumber(),
			() => randomString(),
			() => randomDate(),
			() => randomBuffer(),
		];

		if (depth < 4) {
			generators.push(() => {
				const length = randomInt(0, 8);

				return Array.from({ length }, () => randomKey(depth + 1));
			});
		}

		return generators[randomInt(0, generators.length - 1)]!()!;
	};

	it("should match indexedDB.cmp() for 10_000 random valid keys", () => {
		for (let i = 0; i < 10_000; i++) {
			const a = randomKey();
			const b = randomKey();

			expect(compareAdapterKeys(a, b) as number).toBe(indexedDB.cmp(a, b));
		}
	});

	it("should be antisymmetric for 10_000 random valid keys", () => {
		for (let i = 0; i < 10_000; i++) {
			const a = randomKey();
			const b = randomKey();

			const ab = compareAdapterKeys(a, b);
			const ba = compareAdapterKeys(b, a);

			if (ab === 0) {
				expect(ba).toBe(0);
			} else if (ab > 0) {
				expect(ba).toBeLessThan(0);
			} else {
				expect(ba).toBeGreaterThan(0);
			}
		}
	});
});
