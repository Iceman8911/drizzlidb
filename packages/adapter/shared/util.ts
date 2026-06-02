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
			// Don't allow nested arrays
			if (!Array.isArray(val) && !isValueDirectlyIndexableInAdapter(element))
				return false;
		}

		return true;
	}

	return false;
};
