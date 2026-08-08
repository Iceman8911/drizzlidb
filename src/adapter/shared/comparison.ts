// Inspired by https://github.com/dexie/Dexie.js/blob/30134f6bc3e32a3a2a31cb12e69eb6bc838b0dcd/src/functions/utils.ts#L310

import { DrizzlidbError } from "@/error";

import { ColumnTypeEnum } from "@/shared/column";
import type {
	AdapterSortableValue,
	AdapterValidKey,
	AdapterValidKeyEnum,
} from "./types/adapter";
import { getAdapterKeyType, getAdapterSortableValueType } from "./util";

type ComparisonResult = -1 | 0 | 1;

export type AdapterKeyComparator = (
	key1: AdapterValidKey,
	key2: AdapterValidKey,
) => ComparisonResult;

const NUMERIC_SORTING_RANK = 0;

const VALID_KEY_SORTING_RANK = {
	[ColumnTypeEnum.Number]: NUMERIC_SORTING_RANK,
	[ColumnTypeEnum.Serial]: NUMERIC_SORTING_RANK,
	[ColumnTypeEnum.Date]: 1,
	[ColumnTypeEnum.String]: 2,
	[ColumnTypeEnum.Bytes]: 3,
	[ColumnTypeEnum.Array]: 4,
} as const satisfies Record<AdapterValidKeyEnum, number>;

/** Optimized key-comparison algorithm for all adapter implementations. All adapter implementations must ensure their key-comparison uses this or is identical to this.
 *
 * 	Nearly identical with the native `indexedDB.cmp()` implementation, bar the exception throwing.
 *
 * @returns -1 if the 1st key is less than the 2nd, 0 if the 1st key is equal to the 2nd, and 1 if the 1st key is greater than the 2nd.
 */
export const compareAdapterKeys: AdapterKeyComparator = (key1, key2) => {
	const key1Type = getAdapterKeyType(key1);
	const key2Type = getAdapterKeyType(key2);

	if (key1Type !== key2Type) {
		return VALID_KEY_SORTING_RANK[key1Type] < VALID_KEY_SORTING_RANK[key2Type]
			? -1
			: 1;
	}

	switch (key1Type) {
		case ColumnTypeEnum.Number:
		case ColumnTypeEnum.Serial:
		case ColumnTypeEnum.Date:
		case ColumnTypeEnum.String:
			return key1 > key2 ? 1 : key1 < key2 ? -1 : 0;
		case ColumnTypeEnum.Bytes: {
			return compareUint8Arrays(
				getUint8Array(key1 as BinaryType),
				getUint8Array(key2 as BinaryType),
			);
		}
		case ColumnTypeEnum.Array:
			return compareArrays(key1 as never[], key2 as never[]);
		default:
			// This will only happen if the user forgoes the function typing and forces a crappy input
			throw DrizzlidbError.fromNever(key1Type as never);
	}
};

// Booleans and bigints are treated as numbers
const ANY_SORTABLE_VALUE_SORTING_RANK = {
	...VALID_KEY_SORTING_RANK,
	[ColumnTypeEnum.Boolean]: NUMERIC_SORTING_RANK,
	[ColumnTypeEnum.Bigint]: NUMERIC_SORTING_RANK,
} as const;

export const compareSortableValues = (
	val1: AdapterSortableValue,
	val2: AdapterSortableValue,
): ComparisonResult => {
	const val1Type = getAdapterSortableValueType(val1);
	const val2Type = getAdapterSortableValueType(val2);

	if (val1Type !== val2Type) {
		const val1Rank = ANY_SORTABLE_VALUE_SORTING_RANK[val1Type];
		const val2Rank = ANY_SORTABLE_VALUE_SORTING_RANK[val2Type];

		// bool/bigint/number/serial share rank 0. Comparing across them is just comparison by numeric value — and `>`/`<` already do the right thing. SQLite treats bool/bigint as numbers too; see datatype3.html §4.1.
		if (
			val1Rank === NUMERIC_SORTING_RANK &&
			val2Rank === NUMERIC_SORTING_RANK
		) {
			return val1 > val2 ? 1 : val1 < val2 ? -1 : 0;
		}

		return val1Rank < val2Rank ? -1 : 1;
	}

	switch (val1Type) {
		case ColumnTypeEnum.Number:
		case ColumnTypeEnum.Serial:
		case ColumnTypeEnum.Date:
		case ColumnTypeEnum.String:

		case ColumnTypeEnum.Bigint:
		case ColumnTypeEnum.Boolean:
			return val1 > val2 ? 1 : val1 < val2 ? -1 : 0;
	}

	return compareAdapterKeys(val1 as AdapterValidKey, val2 as AdapterValidKey);
};

const compareArrays = (
	a: AdapterValidKey[],
	b: AdapterValidKey[],
): ComparisonResult => {
	const al = a.length;
	const bl = b.length;
	const l = al < bl ? al : bl;
	for (let i = 0; i < l; ++i) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const res = compareAdapterKeys(a[i]!, b[i]!);
		if (res !== 0) return res;
	}
	return al === bl ? 0 : al < bl ? -1 : 1;
};

const compareUint8Arrays = (a: Uint8Array, b: Uint8Array): ComparisonResult => {
	const al = a.length;
	const bl = b.length;
	const l = al < bl ? al : bl;
	for (let i = 0; i < l; ++i) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
	}
	return al === bl ? 0 : al < bl ? -1 : 1;
};

type BinaryType =
	| ArrayBuffer
	| Uint8ClampedArray
	| ArrayBufferView
	| Uint8Array
	| Int8Array
	| Uint16Array
	| Int16Array
	| Uint32Array
	| Int32Array
	| Float32Array
	| Float64Array;

function getUint8Array(a: BinaryType): Uint8Array {
	if (a instanceof Uint8Array) return a;
	if (ArrayBuffer.isView(a))
		// TypedArray
		return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
	return new Uint8Array(a); // ArrayBuffer
}
