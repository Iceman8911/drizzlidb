import {
	areColumnLikesEqual,
	getColumnFromColumnLike,
	getTableFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { AtLeastOne } from "@/shared/types/util";
import type { AnyIdxBuilderResult } from "./index-builder";

type AtLeastOneColumnLike = AtLeastOne<ColumnLike>;

export const isIndexComposite = (
	indexColumnLikes: AtLeastOneColumnLike,
): boolean => indexColumnLikes.length > 1;

export const isColumnLikeLeftmostInIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean => areColumnLikesEqual(indexColumnLikes[0], columnLike);

export const isColumnLikeLeftmostInNonCompositeIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean =>
	!isIndexComposite(indexColumnLikes) &&
	isColumnLikeLeftmostInIndex(indexColumnLikes, columnLike);

export const isColumnLikeInIndex = (
	indexColumnLikes: AtLeastOneColumnLike,
	columnLike: ColumnLike,
): boolean =>
	indexColumnLikes.some((indexColumnLike) =>
		areColumnLikesEqual(indexColumnLike, columnLike),
	);

export const isAnyOtherColumnLikeInIndexNullable = (
	indexColumnLikes: AtLeastOneColumnLike,
	...exemptedColumnLikes: ReadonlyArray<ColumnLike>
): boolean =>
	indexColumnLikes.some(
		(indexColumnLike) =>
			getColumnFromColumnLike(indexColumnLike)["~cfg"].isNullable &&
			exemptedColumnLikes.every(
				(exempted) => !areColumnLikesEqual(indexColumnLike, exempted),
			),
	);

export const getRelevantIndexesForColumnLike = (
	columnLike: ColumnLike,
): ReadonlyArray<AnyIdxBuilderResult> =>
	getTableFromColumnLike(columnLike).keysFor(columnLike);
