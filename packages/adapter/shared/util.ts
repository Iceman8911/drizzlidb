import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { AdapterKeyTypeEnum } from "./enum";
import type { AdapterValidKey } from "./types/adapter";
import type { GenericObject } from "./types/util";

const getTypeTag = (value: unknown) =>
	Object.prototype.toString.call(value).slice(8, -1);

/** @returns the name of the key's type */
export function getAdapterKeyType(value: AdapterValidKey): AdapterKeyTypeEnum;
/** @returns the name of the key's type if the value is a valid adapter key, else null */
export function getAdapterKeyType(value: unknown): AdapterKeyTypeEnum | null;
export function getAdapterKeyType(value: unknown): AdapterKeyTypeEnum | null {
	switch (typeof value) {
		case "string":
			return AdapterKeyTypeEnum.String;
		case "number":
			return AdapterKeyTypeEnum.Number;
		case "bigint":
			return AdapterKeyTypeEnum.Bigint;
		case "boolean":
			return AdapterKeyTypeEnum.Boolean;
	}

	if (Array.isArray(value)) {
		for (const ele of value) {
			if (!getAdapterKeyType(ele)) return null;
		}
		return AdapterKeyTypeEnum.Array;
	}
	// Matches all typed arrays and data views
	if (ArrayBuffer.isView(value)) return AdapterKeyTypeEnum.Binary;

	// `instanceof` checks are not cross-realm safe so rely on the tag type from `Object.prototype.toString`
	switch (getTypeTag(value)) {
		case "Date":
			return AdapterKeyTypeEnum.Date;
		case "ArrayBuffer":
			return AdapterKeyTypeEnum.Binary;
		default:
			return null;
	}
}

export const isValidAdapterKey = (val: unknown): val is AdapterValidKey =>
	AdapterKeyTypeEnum.$.isValue(getAdapterKeyType(val));

export const getIdFromAdapterKey = (value: AdapterValidKey): string => {
	switch (typeof value) {
		case "string":
			return `string:${value}`;
		case "number":
			return `number:${value}`;
		case "bigint":
			return `bigint:${value}`;
		case "boolean":
			return `boolean:${value}`;
	}

	if (value instanceof Date) return `date:${value.getTime()}`;

	if (Array.isArray(value)) {
		return `array:[${value.map(getIdFromAdapterKey).join(",")}]`;
	}

	// Typed Arrays are implictly `.join()`'d when coerced to strings
	if (value instanceof DataView) {
		return `dataView:${value.byteLength}:[${new Uint8Array(value.buffer, value.byteOffset, value.byteLength)}]`;
	}

	if (ArrayBuffer.isView(value)) {
		return `typedArray:${getTypeTag(value)}:[${value.join(",")}]`;
	}

	if (value instanceof ArrayBuffer) {
		const bytes = new Uint8Array(value);
		return `buffer:${bytes.length}:[${bytes}]`;
	}

	throw new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Unknown value type. Got:${value}`,
	});
};

type AdapterKeyComparisonUtility = (
	...keys: ReadonlyArray<ReadonlyArray<AdapterValidKey>>
) => AdapterValidKey[];

/** Guards against the caller spreading an empty rest (`getUnionOfAdapterKeys(...[])`)  */
const collectValidKeys = (
	...groups: ReadonlyArray<ReadonlyArray<AdapterValidKey | undefined>>
): AdapterValidKey[] =>
	groups.flat().filter((k): k is AdapterValidKey => isValidAdapterKey(k));

/** The first prop is what the difference will be based off
 *
 * E.g.
 *
 * if a = [1, 2, 3], and b = [2, 3, 4], getDifference(a, b) -> [1]
 */
export const getDifferenceOfAdapterKeys: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const excludedIds = new Set(
		collectValidKeys(...others).map(getIdFromAdapterKey),
	);
	return collectValidKeys(a).filter(
		(key) => !excludedIds.has(getIdFromAdapterKey(key)),
	);
};

export const getIntersectionOfAdapterKeys: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const othersIdSets = others.map(
		(group) => new Set(collectValidKeys(group).map(getIdFromAdapterKey)),
	);
	const added = new Set<string>();
	const result: AdapterValidKey[] = [];

	for (const key of collectValidKeys(a)) {
		const id = getIdFromAdapterKey(key);
		if (added.has(id)) continue; // skip duplicates from `a` itself
		if (othersIdSets.every((set) => set.has(id))) {
			added.add(id);
			result.push(key);
		}
	}

	return result;
};

export const getUnionOfAdapterKeys: AdapterKeyComparisonUtility = (
	a,
	...others
) => {
	const seen = new Set<string>();
	const result: AdapterValidKey[] = [];

	for (const key of collectValidKeys(a, ...others)) {
		const id = getIdFromAdapterKey(key);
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
export const dedupeAdapterKeys = (a: ReadonlyArray<AdapterValidKey>) =>
	getUnionOfAdapterKeys(a);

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

export const constructObjectWithKeyPathAndValue = (
	keyPath: string,
	value: unknown,
): GenericObject => {
	const obj: GenericObject = {};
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
