import { areColumnLikesEqual, getColumnFromColumnLike } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { isNotUndefined } from "@/shared/util";
import type { AnyIdxBuilderResult } from "@/table/index-builder";

interface BestQueryableIndex {
	/** If `undefined`, the index is not composite.
	 *
	 * We need to know the position in the array, if its a composite index, for proper querying and optimizations.
	 *
	 * If not `undefined`, `0` is basically the best.
	 */
	columnPositionInCompositeIndex_?: number;

	index_: AnyIdxBuilderResult;
}

const getIndexIfQueryableForColumnLike = (
	columnLike: ColumnLike,
	index: AnyIdxBuilderResult,
): BestQueryableIndex | null => {
	const [firstIndexColumnLike, ...otherIndexColumnLikes] = index.columnLikes;

	// Index can be used directly for querying
	if (areColumnLikesEqual(columnLike, firstIndexColumnLike))
		return otherIndexColumnLikes.length
			? { columnPositionInCompositeIndex_: 0, index_: index }
			: { index_: index };

	// Check for composites where the column-like is not the leftmost

	for (let i = 0; i < otherIndexColumnLikes.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded in for loop>
		const otherColumnLike = otherIndexColumnLikes[i]!;

		if (areColumnLikesEqual(columnLike, otherColumnLike))
			return { columnPositionInCompositeIndex_: i + 1, index_: index };
	}

	return null;
};

const isCompositeKeyEasierToQuery = (
	baseKey: BestQueryableIndex,
	newKey: BestQueryableIndex,
): boolean => {
	// A lower index position means the column is more leftmost in the newKey than in the baseKey
	// Also, we default to 0 even though, technically this cannot be undefined if its truly a composite index (but changing the type is more work than not :p)
	return (
		(baseKey.columnPositionInCompositeIndex_ ?? 0) >
		(newKey.columnPositionInCompositeIndex_ ?? 0)
	);
};

/**
 * The best queryable index will be the one likely to return the smallest list of changes
 *
 * @param columnLike The column to find the best index (if any) for
 * @param table The table in which to search for indexes
 *
 * @returns the best index found, or null, if no indexes for the column exist
 */
export const findBestQueryableIndexForColumnLike = (
	columnLike: ColumnLike,
): BestQueryableIndex | null => {
	const { pk: primaryKey, skMap: secondaryKeys } =
		getColumnFromColumnLike(columnLike).table;

	// When composite keys are found, rather than directly returning them, they are stored in this variable if they're easier to query.
	// This is to ensure that we don't skip a non-composite / easier to query index that *may* exist.
	let tempQueryableCompositeKey: BestQueryableIndex | undefined;

	const possibleQueryablePrimaryKey = getIndexIfQueryableForColumnLike(
		columnLike,
		primaryKey,
	);

	if (possibleQueryablePrimaryKey) {
		if (
			isNotUndefined(
				possibleQueryablePrimaryKey.columnPositionInCompositeIndex_,
			)
		) {
			if (
				!tempQueryableCompositeKey ||
				isCompositeKeyEasierToQuery(
					tempQueryableCompositeKey,
					possibleQueryablePrimaryKey,
				)
			)
				tempQueryableCompositeKey = possibleQueryablePrimaryKey;
		} else return possibleQueryablePrimaryKey;
	}

	for (const secondaryKey of secondaryKeys.values()) {
		const possibleQueryableSecondaryKey = getIndexIfQueryableForColumnLike(
			columnLike,
			secondaryKey,
		);

		if (possibleQueryableSecondaryKey) {
			if (
				isNotUndefined(
					possibleQueryableSecondaryKey.columnPositionInCompositeIndex_,
				)
			) {
				if (
					!tempQueryableCompositeKey ||
					isCompositeKeyEasierToQuery(
						tempQueryableCompositeKey,
						possibleQueryableSecondaryKey,
					)
				)
					tempQueryableCompositeKey = possibleQueryableSecondaryKey;
			} else return possibleQueryableSecondaryKey;
		}
	}

	return tempQueryableCompositeKey ?? null;
};
