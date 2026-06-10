import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { AdapterKeyTypeEnum } from "./enum";
import type { AdapterValidKey } from "./types/adapter";

const getTypeTag = (value: unknown) =>
	Object.prototype.toString.call(value).slice(8, -1);

/** @returns the name of the key's type */
export function getAdapterKeyType(value: AdapterValidKey): AdapterKeyTypeEnum;
/** @returns the name of the key's type if the value is a valid adapter key, else null */
export function getAdapterKeyType(value: unknown): AdapterKeyTypeEnum | null;
export function getAdapterKeyType(value: unknown): AdapterKeyTypeEnum | null {
	if (typeof value === "string") return AdapterKeyTypeEnum.String;
	if (typeof value === "number") return AdapterKeyTypeEnum.Number;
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
	if (typeof value === "string") return `string:${value}`;
	if (typeof value === "number") return `number:${value}`;
	if (value instanceof Date) return `date:${value.getTime()}`;

	if (ArrayBuffer.isView(value)) {
		return `typedArray:${value.byteLength}:${value.byteOffset}`;
	}

	if (value instanceof ArrayBuffer) {
		return `buffer:${value.byteLength}`;
	}

	if (Array.isArray(value)) {
		return `array:[${value.map(getIdFromAdapterKey).join(",")}]`;
	}

	throw new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Unknown value type. Got:${value}`,
	});
};
