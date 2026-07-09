import { isNotUndefined } from "../../../core/src/shared/util";
import type { StorageKeyRange } from "../../base";
import type { AdapterValidKey } from "../../shared";

export const coerceToValidKey = <T extends AdapterValidKey | IDBValidKey>(
	key: T,
): T extends AdapterValidKey ? IDBValidKey : AdapterValidKey => key as never;

export const resolveStorageKeyRangeToIdbRange = (
	range?: StorageKeyRange,
): IDBKeyRange | IDBValidKey | undefined => {
	if (!range) return undefined;

	const { gt, lt, only } = range;

	if (isNotUndefined(only)) return coerceToValidKey(only);

	if (gt && lt)
		return IDBKeyRange.bound(
			coerceToValidKey(gt.key),
			coerceToValidKey(lt.key),
			gt.open,
			lt.open,
		);

	if (gt) return IDBKeyRange.lowerBound(coerceToValidKey(gt.key), gt.open);

	if (lt) return IDBKeyRange.upperBound(coerceToValidKey(lt.key), lt.open);
};
