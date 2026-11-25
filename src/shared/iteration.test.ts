import { describe, expect, it } from "bun:test";
import { chainIterables, filterIterable, mapIterable } from "./iteration";

describe(chainIterables, () => {
	it("chains multiple iterables in order", () => {
		const result = [...chainIterables([1, 2], [3, 4])];

		expect(result).toEqual([1, 2, 3, 4]);
	});

	it("skips empty iterables", () => {
		const result = [...chainIterables([], [1], [], [2])];

		expect(result).toEqual([1, 2]);
	});

	it("works with a single iterable", () => {
		const result = [...chainIterables([1, 2, 3])];

		expect(result).toEqual([1, 2, 3]);
	});

	it("returns an empty sequence when given only empty iterables", () => {
		const result = [...chainIterables([], new Set<never>())];

		expect(result).toEqual([]);
	});

	it("chains different iterable types", () => {
		const result = [
			...chainIterables(
				[1, 2],
				new Set([3, 4]),
				(function* () {
					yield 5;
				})(),
			),
		];

		expect(result).toEqual([1, 2, 3, 4, 5]);
	});
});

describe(mapIterable, () => {
	const testArray = [1, 2, 3, 4] as const;

	it("maps an iterable to a new set of values of same type", () => {
		expect([...mapIterable(testArray, (val) => val * 2)]).toEqual([2, 4, 6, 8]);
	});

	it("maps an iterable to a new set of values of different type", () => {
		expect([...mapIterable(testArray, String)]).toEqual(["1", "2", "3", "4"]);
	});

	it("returns an empty sequence for an empty iterable", () => {
		expect([...mapIterable([], (val) => val)]).toEqual([]);
	});

	it("works with a single element", () => {
		expect([...mapIterable([42], (val) => val + 1)]).toEqual([43]);
	});

	it("works with a Set", () => {
		expect([...mapIterable(new Set([1, 2, 3]), (val) => `n${val}`)]).toEqual([
			"n1",
			"n2",
			"n3",
		]);
	});

	it("works with a generator", () => {
		const gen = (function* () {
			yield 1;
			yield 2;
		})();
		expect([...mapIterable(gen, (val) => val ** 2)]).toEqual([1, 4]);
	});

	it("preserves order", () => {
		expect([...mapIterable([3, 1, 2], (val) => val)]).toEqual([3, 1, 2]);
	});

	it("is lazy and does not consume the iterable until iterated", () => {
		let calls = 0;
		const source = (function* () {
			calls++;
			yield 1;
			calls++;
			yield 2;
		})();

		const mapped = mapIterable(source, (val) => val * 10);

		// Nothing consumed yet
		expect(calls).toBe(0);

		const first = mapped.next();
		expect(first.value).toBe(10);
		expect(first.done).toBe(false);
		expect(calls).toBe(1);

		const second = mapped.next();
		expect(second.value).toBe(20);
		expect(second.done).toBe(false);
		expect(calls).toBe(2);

		const third = mapped.next();
		expect(third.done).toBe(true);
	});

	it("passes only the value to the mapper", () => {
		const mapped = mapIterable(["a", "b"], (val) => val.toUpperCase());

		expect([...mapped]).toEqual(["A", "B"]);
	});

	it("returns a generator that can be iterated multiple times via reconstruction", () => {
		const source = [1, 2, 3];

		expect([...mapIterable(source, (val) => val)]).toEqual([1, 2, 3]);
		expect([...mapIterable(source, (val) => val)]).toEqual([1, 2, 3]);
	});
});

describe(filterIterable, () => {
	const testArray = [1, 2, 3, 4] as const;

	it("filters an iterable to only matching values", () => {
		expect([...filterIterable(testArray, (val) => val % 2 === 0)]).toEqual([
			2, 4,
		]);
	});

	it("returns an empty sequence when nothing matches", () => {
		expect([...filterIterable(testArray, (val) => val > 10)]).toEqual([]);
	});

	it("returns an empty sequence for an empty iterable", () => {
		expect([...filterIterable([], (val) => val)]).toEqual([]);
	});

	it("keeps every element when the predicate always returns true", () => {
		expect([...filterIterable(testArray, () => true)]).toEqual([1, 2, 3, 4]);
	});

	it("works with a Set", () => {
		expect([...filterIterable(new Set([1, 2, 3]), (val) => val !== 2)]).toEqual(
			[1, 3],
		);
	});

	it("works with a generator", () => {
		const gen = (function* () {
			yield 1;
			yield 2;
			yield 3;
		})();
		expect([...filterIterable(gen, (val) => val !== 2)]).toEqual([1, 3]);
	});

	it("preserves order", () => {
		expect([...filterIterable([3, 1, 2], (val) => val !== 1)]).toEqual([3, 2]);
	});

	it("is lazy and does not consume the iterable until iterated", () => {
		let calls = 0;
		const source = (function* () {
			calls++;
			yield 1;
			calls++;
			yield 2;
		})();

		const filtered = filterIterable(source, (val) => val > 0);

		// Nothing consumed yet
		expect(calls).toBe(0);

		const first = filtered.next();
		expect(first.value).toBe(1);
		expect(first.done).toBe(false);
		expect(calls).toBe(1);

		const second = filtered.next();
		expect(second.value).toBe(2);
		expect(second.done).toBe(false);
		expect(calls).toBe(2);

		const third = filtered.next();
		expect(third.done).toBe(true);
	});

	it("calls the predicate exactly once per element", () => {
		let predicateCalls = 0;
		const filtered = filterIterable(testArray, (val) => {
			predicateCalls++;
			return val % 2 === 1;
		});

		expect([...filtered]).toEqual([1, 3]);
		expect(predicateCalls).toBe(4);
	});

	it("does not skip elements following a filtered-out element", () => {
		expect([...filterIterable([1, 2, 3, 4, 5, 6], (val) => val !== 2)]).toEqual(
			[1, 3, 4, 5, 6],
		);
	});
});
