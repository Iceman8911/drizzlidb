import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { AdapterValueDirectlyIndexable } from "./types/adapter";

export const isValueDirectlyIndexableInAdapter = (
	val: unknown,
): val is AdapterValueDirectlyIndexable => {
	const typeOfVal = typeof val;

	if (typeOfVal === "string" || typeOfVal === "number") return true;

	if (
		val instanceof Date ||
		val instanceof ArrayBuffer ||
		ArrayBuffer.isView(val)
	)
		return true;

	if (Array.isArray(val)) {
		for (const element of val) {
			// Don't allow nested arrays and ensure each element is directly indexable
			if (Array.isArray(element) || !isValueDirectlyIndexableInAdapter(element))
				return false;
		}

		return true;
	}

	return false;
};

export const getIdFromDirectlyIndexableAdapterValue = (
	value: AdapterValueDirectlyIndexable,
): string => {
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
		return `array:[${value.map(getIdFromDirectlyIndexableAdapterValue).join(",")}]`;
	}

	throw new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Unknown value type. Got:${value}`,
	});
};
