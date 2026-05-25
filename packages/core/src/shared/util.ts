import type { Promisable } from "type-fest";
import type { BaseColumn } from "../column/base";
import type { IdbTypeCompatible } from "./types/idb";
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
export const executeCallbackWithResolvedDeps = async (
	{
		cb,
		row,
		deps,
	}: {
		deps?: ReadonlyArray<BaseColumn>;
		cb(...deps: unknown[]): Promisable<IdbTypeCompatible>;

		/** This should be a row of data gotten from a table */
		row: GenericObject;
	},
	validateDependency?: (depColumnName: string) => void,
): Promise<IdbTypeCompatible> => {
	const resolvedDepValues =
		deps?.map(({ name: depColumnName }) => {
			validateDependency?.(depColumnName);

			return row[depColumnName];
		}) ?? [];

	/** The async method will unwrap this if it's a promise implictly */
	return cb(...resolvedDepValues);
};
