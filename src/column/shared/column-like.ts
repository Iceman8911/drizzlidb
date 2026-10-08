import type {
	AdapterSortableValue,
	GetTypeAtPathInObject,
} from "@/adapter/shared";
import type { Column } from "../base";
import type { ColumnWithKeyPath } from "./keypath";
import type { InferColumnTypeAsValue } from "./types/column-helpers";

/** Either a column or an object containing a column and it's keypath and data type at the keypath  */
export type ColumnLike = Column | ColumnWithKeyPath;

export type GetColumnFromColumnLike<TColumnLike extends ColumnLike> =
	TColumnLike extends Column
		? TColumnLike
		: TColumnLike extends ColumnWithKeyPath
			? TColumnLike["column"]
			: never;

type _InferOutputTypeFromColumnWithKeyPath<
	TColumnWithKeyPath extends ColumnWithKeyPath,
> = GetTypeAtPathInObject<
	InferColumnTypeAsValue<TColumnWithKeyPath["column"], "select">,
	TColumnWithKeyPath["keyPath"]
>;

export type InferOutputTypeFromColumnLike<TColumnLike extends ColumnLike> =
	TColumnLike extends Column
		? InferColumnTypeAsValue<TColumnLike, "select">
		: TColumnLike extends ColumnWithKeyPath
			? _InferOutputTypeFromColumnWithKeyPath<TColumnLike>
			: never;

/** Whether it obviously makes sense that a particular column-likes value can be sorted / ordered / compared */
export type DoesColumnLikeHaveOrderingSemantics<
	TColumnLike extends ColumnLike,
	// cached helpers
	TOutputType = NonNullable<InferOutputTypeFromColumnLike<TColumnLike>>,
> = TOutputType extends AdapterSortableValue // Nullable columns should be allowed too
	? TOutputType extends never
		? false
		: true
	: false;

export type IsColumnLikeIndexable<TColumnLike extends ColumnLike> =
	TColumnLike extends Column
		? TColumnLike["~state"]["isIndexable"]
		: // Assume all key-path column likes are indexable, since that's the only allowed structure, type-wise
			true;
