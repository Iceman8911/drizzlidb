import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnTypeEnum } from "@/shared/column";
import { createInternalError } from "@/shared/error";
import type { GenericObject } from "@/shared/types/util";
import { getValueTypeName } from "@/shared/util";
import type {
	AdapterSortableValue,
	AdapterSortableValueEnum,
	AdapterValidKey,
	AdapterValidKeyEnum,
} from "./types/adapter";

/** @returns the name of the key's type */
export function getAdapterKeyType(value: AdapterValidKey): AdapterValidKeyEnum;
/** @returns the name of the key's type if the value is a valid adapter key, else null */
export function getAdapterKeyType(value: unknown): AdapterValidKeyEnum | null;
export function getAdapterKeyType(value: unknown): AdapterValidKeyEnum | null {
	switch (typeof value) {
		case "string":
			return ColumnTypeEnum.String;
		case "number":
			// `NaN` is not a valid key.
			if (Number.isNaN(value)) return null;
			return ColumnTypeEnum.Number;
	}

	if (Array.isArray(value)) {
		for (const ele of value) {
			if (!getAdapterKeyType(ele)) return null;
		}
		return ColumnTypeEnum.Array;
	}
	// Matches all typed arrays and data views
	if (ArrayBuffer.isView(value)) return ColumnTypeEnum.Bytes;

	// `instanceof` checks are not cross-realm safe so rely on the tag type from `Object.prototype.toString`
	switch (getValueTypeName(value)) {
		case "Date":
			return ColumnTypeEnum.Date;
		case "ArrayBuffer":
			return ColumnTypeEnum.Bytes;
		default:
			return null;
	}
}

/** @returns the name of the value's type */
export function getAdapterSortableValueType(
	value: AdapterSortableValue,
): AdapterSortableValueEnum;
/** @returns the name of the value's type if the value is a valid adapter key, else null */
export function getAdapterSortableValueType(
	value: unknown,
): AdapterSortableValueEnum | null;
export function getAdapterSortableValueType(
	value: unknown,
): AdapterSortableValueEnum | null {
	switch (typeof value) {
		case "bigint":
			return ColumnTypeEnum.Bigint;
		case "boolean":
			return ColumnTypeEnum.Boolean;
	}

	return getAdapterKeyType(value);
}

export const isValidAdapterKey = (val: unknown): val is AdapterValidKey =>
	!!getAdapterKeyType(val);

export const isSortableAdapterValue = (
	val: unknown,
): val is AdapterSortableValue => !!getAdapterSortableValueType(val);

export const getIdFromAdapterKey = (value: AdapterValidKey): string => {
	switch (typeof value) {
		case "string":
			return `string:${value}`;
		case "number":
			return `number:${value}`;
	}

	if (value instanceof Date) return `date:${value.getTime()}`;

	if (Array.isArray(value)) {
		return `array:[${value.map(getIdFromAdapterKey).join(",")}]`;
	}

	// Typed Arrays are implictly `.join()`'d when coerced to strings
	if (ArrayBuffer.isView(value)) {
		return `typedArray:${getValueTypeName(value)}:[${value.join(",")}]`;
	}

	if (value instanceof ArrayBuffer) {
		const bytes = new Uint8Array(value);
		return `buffer:${bytes.length}:[${bytes}]`;
	}

	throw createInternalError(`Unknown value type. Got:${value}`);
};

export const getIdFromAdapterSortableValue = (
	value: AdapterSortableValue,
): string => {
	switch (typeof value) {
		case "bigint":
			return `bigint:${value}`;
		case "boolean":
			return `boolean:${value}`;
	}

	if (Array.isArray(value))
		return `array:${value.map(getIdFromAdapterSortableValue).join("_")}`;

	return getIdFromAdapterKey(value);
};

type AdapterKeyComparisonUtility = (
	...keys: ReadonlyArray<ReadonlyArray<AdapterSortableValue>>
) => AdapterSortableValue[];

/** Guards against the caller spreading an empty rest (`getUnionOfAdapterKeys(...[])`)  */
const collectValidKeys = (
	...groups: ReadonlyArray<ReadonlyArray<AdapterSortableValue | undefined>>
): AdapterSortableValue[] =>
	groups.flat().filter((k) => isSortableAdapterValue(k));

/** The first prop is what the difference will be based off
 *
 * E.g.
 *
 * if a = [1, 2, 3], and b = [2, 3, 4], getDifference(a, b) -> [1]
 */
export const getDifferenceOfSortableValues: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const excludedIds = new Set(
		collectValidKeys(...others).map(getIdFromAdapterSortableValue),
	);
	return collectValidKeys(a).filter(
		(key) => !excludedIds.has(getIdFromAdapterSortableValue(key)),
	);
};

export const getIntersectionOfSortableValues: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const othersIdSets = others.map(
		(group) =>
			new Set(collectValidKeys(group).map(getIdFromAdapterSortableValue)),
	);
	const added = new Set<string>();
	const result: AdapterSortableValue[] = [];

	for (const key of collectValidKeys(a)) {
		const id = getIdFromAdapterSortableValue(key);
		if (added.has(id)) continue; // skip duplicates from `a` itself
		if (othersIdSets.every((set) => set.has(id))) {
			added.add(id);
			result.push(key);
		}
	}

	return result;
};

export const getUnionOfSortableValues: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const seen = new Set<string>();
	const result: AdapterSortableValue[] = [];

	for (const key of collectValidKeys(a, ...others)) {
		const id = getIdFromAdapterSortableValue(key);
		if (!seen.has(id)) {
			seen.add(id);
			result.push(key);
		}
	}

	return result;
};

/** Deduplicates an array of adapter keys, preserving first-occurrence order.
 *
 * Just a wrapper for clarity.
 */
export const dedupeSortableValues = (a: ReadonlyArray<AdapterSortableValue>) =>
	getUnionOfSortableValues(a);

const splitKeyPath = (keyPath: string): ReadonlyArray<string> =>
	keyPath.split(".").map((str) => str.trim());

const validateKeyPathFragment = (fragment: string): string => {
	const [firstChar] = fragment;

	if (!firstChar)
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: "Key path segments cannot be empty",
		});

	if (firstChar >= "0" && firstChar <= "9")
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: `Sub-paths cannot start with numbers. Got '${fragment}'`,
		});

	return fragment;
};

/** @returns the constituent sub-paths of a key path */
export const getKeyPathFragments = (keyPath: string): ReadonlyArray<string> =>
	splitKeyPath(keyPath).map(validateKeyPathFragment);

/** Validates & normalizes a key path and returns it */
export const normalizeKeyPath = (keyPath: string): string =>
	getKeyPathFragments(keyPath).join(".");

/**
 *
 * @param obj The object to check
 * @param keyPath A dot notation-style path, e.g `foo.bar`, `user.meta.id`, `id`, etc
 * @returns `undefined` if the path didn't resolve fully, or the value if it did
 */
export const getValueAtKeyPathInObject = (
	obj: unknown,
	keyPath: string,
): unknown => {
	let val: unknown = obj;

	for (const str of getKeyPathFragments(keyPath)) {
		if (typeof val === "object" && val && str in val) {
			val = val[str as never];
		} else return undefined;
	}

	return val;
};

/**
 *
 * @param keyPath An IndexedDB-compliant keypath
 * @param value The value to set
 * @param obj The object to modify. Defaults to an empty object
 * @returns The modified object
 */
export const setValueAtKeyPathInObject = (
	keyPath: string,
	value: unknown,
	obj: GenericObject = {},
): GenericObject => {
	let level = obj;

	getKeyPathFragments(keyPath).forEach((path, i, arr) => {
		// At the last path fragment, so just set the value
		if (arr.length - 1 === i) {
			level[path] = value;
		} else {
			// Nest further
			level = level[path] = {};
		}
	});

	return obj;
};
