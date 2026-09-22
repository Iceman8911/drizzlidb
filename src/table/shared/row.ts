import type { ReadonlyStorageTableRow } from "@/adapter/base";
import {
	type AdapterValidKey,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "@/adapter/shared";
import { getFullKeyPathFromColumnLike } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { AtLeastOne } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";

// Ensure this isn't redundant
const getAdapterKeyForColumnLikeInRow = (
	columnLike: ColumnLike,
	row: ReadonlyStorageTableRow,
): AdapterValidKey | undefined => {
	const fullKeyPath = getFullKeyPathFromColumnLike(columnLike);

	const rowValueAtKeyPath = getValueAtKeyPathInObject(row, fullKeyPath);

	if (isValidAdapterKey(rowValueAtKeyPath)) return rowValueAtKeyPath;
};

export const getAdapterKeyForColumnLikesInRow = (
	[firstColumnLike, ...otherColumnLikes]: AtLeastOne<ColumnLike>,
	row: ReadonlyStorageTableRow,
): AdapterValidKey | undefined => {
	const firstColumnLikeRowValue = getAdapterKeyForColumnLikeInRow(
		firstColumnLike,
		row,
	);

	if (!isNotUndefined(firstColumnLikeRowValue)) return;

	if (otherColumnLikes.length) {
		const keys: AdapterValidKey[] = [firstColumnLikeRowValue];

		for (const columnLike of otherColumnLikes) {
			const rowValue = getAdapterKeyForColumnLikeInRow(columnLike, row);

			if (!isNotUndefined(rowValue)) return;

			keys.push(rowValue);
		}

		return keys;
	} else {
		// A non-composite primary key doesn't wrap it's adapter key
		return firstColumnLikeRowValue;
	}
};
