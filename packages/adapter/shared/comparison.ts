// Inspired by https://github.com/dexie/Dexie.js/blob/30134f6bc3e32a3a2a31cb12e69eb6bc838b0dcd/src/functions/utils.ts#L310

import { DrizzlidbError } from "@repo/error";
import { type AdapterValueDirectlyIndexable, getAdapterKeyType } from ".";
import { AdapterKeyTypeEnum } from "./enum";

export function cmp(
	key1: AdapterValueDirectlyIndexable,
	key2: AdapterValueDirectlyIndexable,
): number {
	const key1Type = getAdapterKeyType(key1);
	const key2Type = getAdapterKeyType(key2);

	if (key1Type !== key2Type) {
		if (key1Type === AdapterKeyTypeEnum.Array) return 1;
		if (key2Type === AdapterKeyTypeEnum.Array) return -1;
		if (key1Type === AdapterKeyTypeEnum.Binary) return 1;
		if (key2Type === AdapterKeyTypeEnum.Binary) return -1;
		if (key1Type === AdapterKeyTypeEnum.String) return 1;
		if (key2Type === AdapterKeyTypeEnum.Number) return -1;
		if (key1Type === AdapterKeyTypeEnum.Date) return 1;
		if (key2Type !== AdapterKeyTypeEnum.Date) return -1;
		return -1;
	}

	switch (key1Type) {
		case AdapterKeyTypeEnum.Number:
		case AdapterKeyTypeEnum.Date:
		case AdapterKeyTypeEnum.String:
			return key1 > key2 ? 1 : key1 < key2 ? -1 : 0;
		case AdapterKeyTypeEnum.Binary: {
			return compareUint8Arrays(
				getUint8Array(key1 as BinaryType),
				getUint8Array(key2 as BinaryType),
			);
		}
		case AdapterKeyTypeEnum.Array:
			return compareArrays(key1 as never[], key2 as never[]);
		default:
			// This will only happen if the user forgoes the function typing and forces a crappy input
			throw DrizzlidbError.fromNever(key1Type as never);
	}
}

export function compareArrays(
	a: AdapterValueDirectlyIndexable[],
	b: AdapterValueDirectlyIndexable[],
): number {
	const al = a.length;
	const bl = b.length;
	const l = al < bl ? al : bl;
	for (let i = 0; i < l; ++i) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const res = cmp(a[i]!, b[i]!);
		if (res !== 0) return res;
	}
	return al === bl ? 0 : al < bl ? -1 : 1;
}

export function compareUint8Arrays(a: Uint8Array, b: Uint8Array) {
	const al = a.length;
	const bl = b.length;
	const l = al < bl ? al : bl;
	for (let i = 0; i < l; ++i) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
	}
	return al === bl ? 0 : al < bl ? -1 : 1;
}

type BinaryType =
	| ArrayBuffer
	| DataView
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
		// TypedArray or DataView
		return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
	return new Uint8Array(a); // ArrayBuffer
}
