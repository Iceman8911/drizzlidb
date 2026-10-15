/** biome-ignore-all lint/style/noNonNullAssertion: <they'r all in bounded checks> */

import { createInternalError } from "./error";
import type { AtLeastOne } from "./types/util";

export const getRandomUuid = (): ReturnType<typeof crypto.randomUUID> =>
	crypto.randomUUID();

export const clone = <T>(val: T, deep = false): T =>
	deep ? structuredClone(val) : { ...val };

export const isNotUndefined = <T>(val: T): val is NonNullable<T> =>
	val !== undefined;

/** Returns the runtime type tag of `value` (e.g. `Number`, `String`, `Date`,
 * `ArrayBuffer`, `Null`, `Undefined`). Cross-realm safe — uses
 * `Object.prototype.toString` instead of `instanceof` or `constructor.name`. */
export const getValueTypeName = (value: unknown): string =>
	Object.prototype.toString.call(value).slice(8, -1);

export const normalizeOptionalArray = <T extends ReadonlyArray<unknown>>(
	arr: T | undefined,
): T => arr ?? ([] as unknown as T);

const ANY_CHARACTER_REGEX = /\p{L}/u;

/** i.e `ab` -> `ab`, `Ab`, `aB`, `AB` */
export const getAllUpperAndLowerCaseCombinations = (
	input: string,
): string[] => {
	const letters: number[] = [];

	// record letter positions
	for (let i = 0; i < input.length; i++) {
		if (ANY_CHARACTER_REGEX.test(input[i]!)) letters.push(i);
	}

	const k = letters.length;
	const total = 1 << k;
	const res: string[] = [];

	for (let mask = 0; mask < total; mask++) {
		const arr = input.split("");

		for (let bit = 0; bit < k; bit++) {
			const pos = letters[bit];
			const char = arr[pos!]!;

			if ((mask & (1 << bit)) !== 0) {
				arr[pos!] = char.toUpperCase();
			} else {
				arr[pos!] = char.toLowerCase();
			}
		}

		res.push(arr.join(""));
	}

	return res;
};

export const isArray = (val: unknown): val is readonly unknown[] =>
	Array.isArray(val);

export const assertAtLeastOne = <TElement>(
	arr: ReadonlyArray<TElement>,
): AtLeastOne<TElement> => {
	if (arr.length < 1)
		throw createInternalError("Array needs at least one element");

	return arr as never;
};
