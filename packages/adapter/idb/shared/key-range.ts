import { isNotUndefined } from "../../../core/src/shared/util";
import type { StorageKeyRange } from "../../base";
import type { AdapterValueDirectlyIndexable } from "../../shared";

export const coerceToValidKey = <
	T extends AdapterValueDirectlyIndexable | IDBValidKey,
>(
	key: T,
): T extends AdapterValueDirectlyIndexable
	? IDBValidKey
	: AdapterValueDirectlyIndexable => key as never;

export const resolveStorageKeyRangeToIdbRange = (
	range?: StorageKeyRange,
): IDBKeyRange | IDBValidKey | undefined => {
	if (!range) return undefined;

	const { gt, lt, only } = range;

	if (isNotUndefined(only)) return coerceToValidKey(only);

	if (gt && lt) return IDBKeyRange.bound(gt.key, lt.key, gt.open, lt.open);

	if (gt) return IDBKeyRange.lowerBound(gt.key, gt.open);

	if (lt) return IDBKeyRange.upperBound(lt.key, lt.open);
};
