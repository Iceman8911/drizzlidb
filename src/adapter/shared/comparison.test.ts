/** biome-ignore-all lint/style/noNonNullAssertion: <Bounded checks prevent nullish pain> */
import { describe, expect, it } from "bun:test";
import { compareAdapterKeys, compareSortableValues } from "./comparison";
import "fake-indexeddb/auto";
import type { AdapterSortableValue, AdapterValidKey } from "./types/adapter";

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

// `compareSortableValues` extends `compareAdapterKeys` with boolean + bigint.
// For pure AdapterValidKey inputs it must match indexedDB.cmp() (delegated),
// and it must be antisymmetric. bool/bigint add new ranks that IDB refuses,
// so those are covered by unit tests below rather than the differential test.
describe(compareSortableValues, () => {
	// Same generators as above, re-used for the AdapterValidKey subset.
	const randomInt = (min: number, max: number) =>
		Math.floor(Math.random() * (max - min + 1)) + min;

	const randomString = () =>
		Array.from({ length: randomInt(0, 32) }, () =>
			String.fromCharCode(randomInt(32, 126)),
		).join("");

	const randomBuffer = () => {
		const bytes = new Uint8Array(randomInt(0, 32));
		for (let i = 0; i < bytes.length; i++) bytes[i] = randomInt(0, 255);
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
		if (Math.random() < 0.3)
			return edgeCases[randomInt(0, edgeCases.length - 1)]!;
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
			generators.push(() =>
				Array.from({ length: randomInt(0, 8) }, () => randomKey(depth + 1)),
			);
		}
		return generators[randomInt(0, generators.length - 1)]!()!;
	};

	it("matches indexedDB.cmp() for 10_000 random AdapterValidKey inputs (delegated)", () => {
		for (let i = 0; i < 10_000; i++) {
			const a = randomKey();
			const b = randomKey();
			expect(compareSortableValues(a, b) as number).toBe(indexedDB.cmp(a, b));
		}
	});

	it("is antisymmetric for 10_000 random AdapterValidKey inputs (delegated)", () => {
		for (let i = 0; i < 10_000; i++) {
			const a = randomKey();
			const b = randomKey();
			const ab = compareSortableValues(a, b);
			const ba = compareSortableValues(b, a);
			if (ab === 0) expect(ba).toBe(0);
			else if (ab > 0) expect(ba).toBeLessThan(0);
			else expect(ba).toBeGreaterThan(0);
		}
	});

	it("compares booleans (false < true)", () => {
		expect(compareSortableValues(false, false)).toBe(0);
		expect(compareSortableValues(true, true)).toBe(0);
		expect(compareSortableValues(false, true)).toBe(-1);
		expect(compareSortableValues(true, false)).toBe(1);
	});

	it("compares bigints", () => {
		expect(compareSortableValues(0n, 0n)).toBe(0);
		expect(compareSortableValues(0n, -0n)).toBe(0);
		expect(compareSortableValues(-1n, 0n)).toBe(-1);
		expect(compareSortableValues(-1n, 1n)).toBe(-1);
		expect(compareSortableValues(1n, -1n)).toBe(1);
		// Values that don't fit in `number` must still order correctly
		expect(compareSortableValues(2n ** 100n, 2n ** 100n - 1n)).toBe(1);
		expect(compareSortableValues(9_999_999_999_999_999_999n, 1n)).toBe(1);
	});

	it("folds boolean and bigint into the numeric rank (cross-type ordering)", () => {
		// The numeric family (bool/number/serial/bigint) shares rank 0 SQL-style:
		// booleans/bigints are "alternative spellings" of numbers. JS relational
		// ops widen to the precision-safe type internally, so equal-valued pairs
		// across these types compare equal, and antisymmetry holds.

		// number ↔ boolean
		expect(compareSortableValues(0, false)).toBe(0);
		expect(compareSortableValues(1, true)).toBe(0);
		expect(compareSortableValues(false, 0)).toBe(0);
		expect(compareSortableValues(true, 1)).toBe(0);
		expect(compareSortableValues(2, true)).toBe(1);
		expect(compareSortableValues(true, 2)).toBe(-1);
		expect(compareSortableValues(-1, false)).toBe(-1);

		// number ↔ bigint (precision-safe widening)
		expect(compareSortableValues(5, 5n)).toBe(0);
		expect(compareSortableValues(5n, 5)).toBe(0);
		expect(compareSortableValues(5, 6n)).toBe(-1);
		expect(compareSortableValues(6n, 5)).toBe(1);

		// boolean ↔ bigint (coerce through the widest type)
		expect(compareSortableValues(1n, true)).toBe(0);
		expect(compareSortableValues(true, 1n)).toBe(0);
		expect(compareSortableValues(0n, false)).toBe(0);
		expect(compareSortableValues(2n, true)).toBe(1);

		// Bigint precision preserved across the widening boundary — a bigint
		// well beyond MAX_SAFE_INTEGER must still order correctly vs. a number.
		expect(compareSortableValues(2n ** 100n, Number.MAX_SAFE_INTEGER)).toBe(1);
		expect(compareSortableValues(2n ** 100n - 1n, 2n ** 100n)).toBe(-1);

		// Fractional numbers compare correctly against bigints (no BigInt()
		// coercion that would throw on non-integers).
		expect(compareSortableValues(1.5, 1n)).toBe(1);
		expect(compareSortableValues(1n, 1.5)).toBe(-1);
	});

	it("ranks numbers (incl. bigint) below Dates, strings, bytes, arrays", () => {
		// Number/Bigint rank 0 — ordered below all non-numeric sortable types
		expect(compareSortableValues(5, new Date(0))).toBe(-1);
		expect(compareSortableValues(new Date(0), 5)).toBe(1);
		expect(compareSortableValues(5n, "a")).toBe(-1);
		expect(compareSortableValues("a", 5n)).toBe(1);
		expect(compareSortableValues(0n, new Uint8Array([0]))).toBe(-1);
		expect(compareSortableValues(new Uint8Array([0]), 0n)).toBe(1);
	});

	it("delegation is exact: agrees with compareAdapterKeys for AdapterValidKey inputs", () => {
		const pairs: ReadonlyArray<readonly [AdapterValidKey, AdapterValidKey]> = [
			[1, 2],
			["a", "b"],
			[new Date(1), new Date(2)],
			[new Uint8Array([1]).buffer, new Uint8Array([2]).buffer],
			[[], [1]],
			[
				[1, "a"],
				[1, "b"],
			],
		];
		for (const [a, b] of pairs) {
			expect(compareSortableValues(a, b)).toBe(compareAdapterKeys(a, b));
			expect(compareSortableValues(b, a)).toBe(compareAdapterKeys(b, a));
		}
	});

	it("matches indexedDB.cmp() across heterogeneous AdapterValidKey pairs", () => {
		// Cross-type AdapterValidKey pairs still delegate cleanly
		const pairs: ReadonlyArray<
			readonly [AdapterSortableValue, AdapterSortableValue]
		> = [
			[1, "1"],
			["1", new Date(1)],
			[new Date(1), new Uint8Array([1]).buffer],
			[new Uint8Array([1]).buffer, [1]],
		];
		for (const [a, b] of pairs) {
			if (
				typeof a !== "boolean" &&
				typeof a !== "bigint" &&
				typeof b !== "boolean" &&
				typeof b !== "bigint"
			) {
				expect(compareSortableValues(a, b) as number).toBe(
					indexedDB.cmp(a, b as AdapterValidKey),
				);
			}
		}
	});
});
