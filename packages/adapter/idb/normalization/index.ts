import type { AdapterValidKey } from "../../shared";
import { getIndexableFromBigint } from "./bigint";
import { getIndexableFromBoolean } from "./boolean";

export const getIndexableFromAdapterKey = (
	key: AdapterValidKey,
): IDBValidKey => {
	switch (typeof key) {
		case "bigint":
			return getIndexableFromBigint(key) as BufferSource;
		case "boolean":
			return getIndexableFromBoolean(key);
	}

	if (Array.isArray(key)) {
		return key.map(getIndexableFromAdapterKey);
	}

	return key as IDBValidKey;
};
