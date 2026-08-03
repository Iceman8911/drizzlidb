import { describe, expect, it } from "bun:test";
import { chainIterables } from "./iteration";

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
