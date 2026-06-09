/** biome-ignore-all lint/style/noNonNullAssertion: <they'r all in bounded checks> */
import type { AdapterCompatibleValue } from "@repo/adapter/shared";
import type { BaseColumn } from "../column/base";
import type { GenericObject } from "./types/util";

export const getRandomUuid = (): ReturnType<typeof crypto.randomUUID> =>
	crypto.randomUUID();

export const clone = <T>(val: T, deep = false): T =>
	deep ? structuredClone(val) : { ...val };

export const isNotUndefined = <T>(val: T): val is NonNullable<T> =>
	val !== undefined;

export const normalizeOptionalArray = <T extends ReadonlyArray<unknown>>(
	arr: T | undefined,
): T => arr ?? ([] as unknown as T);

/**
 * For cases where values are generated based off dependent columns like in column addition during migrations
 *
 * @param arg deps and cb to resolve alongside a record of data to pull from
 * @param validateDependency in case you need throw
 */
export const executeCallbackWithResolvedDeps = (
	{
		cb,
		row,
		deps,
	}: {
		deps?: ReadonlyArray<BaseColumn>;
		cb(...deps: unknown[]): AdapterCompatibleValue;

		/** This should be a row of data gotten from a table */
		row: GenericObject;
	},
	validateDependency?: (depColumnName: string) => void,
): AdapterCompatibleValue => {
	const resolvedDepValues =
		deps?.map(({ name: depColumnName }) => {
			validateDependency?.(depColumnName);

			return row[depColumnName];
		}) ?? [];

	/** The async method will unwrap this if it's a promise implictly */
	return cb(...resolvedDepValues);
};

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
