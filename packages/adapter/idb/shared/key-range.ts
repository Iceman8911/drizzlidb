import { isNotUndefined } from "../../../core/src/shared/util";
import type { StorageKeyRange } from "../../base";
import type { AdapterValidKey } from "../../shared";
import { getIndexableFromAdapterKey } from "../normalization";

export const coerceToValidKey = <T extends AdapterValidKey | IDBValidKey>(
	key: T,
): T extends AdapterValidKey ? IDBValidKey : AdapterValidKey => key as never;

export const resolveStorageKeyRangeToIdbRange = (
	range?: StorageKeyRange,
): IDBKeyRange | IDBValidKey | undefined => {
	if (!range) return undefined;

	const { gt, lt, only } = range;

	if (isNotUndefined(only)) return getIndexableFromAdapterKey(only);

	if (gt && lt)
		return IDBKeyRange.bound(
			getIndexableFromAdapterKey(gt.key),
			getIndexableFromAdapterKey(lt.key),
			gt.open,
			lt.open,
		);

	if (gt)
		return IDBKeyRange.lowerBound(getIndexableFromAdapterKey(gt.key), gt.open);

	if (lt)
		return IDBKeyRange.upperBound(getIndexableFromAdapterKey(lt.key), lt.open);
};
