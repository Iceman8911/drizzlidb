import type { GetTypeAtPathInObject } from "@/adapter/shared";
import type { Column } from "../base";
import type { ColumnWithKeyPath } from "./keypath";
import type { InferColumnTypeAsValue } from "./types/column-helpers";

/** Either a column or an object containing a column and it's keypath and data type at the keypath  */
export type ColumnLike = Column | ColumnWithKeyPath;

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
