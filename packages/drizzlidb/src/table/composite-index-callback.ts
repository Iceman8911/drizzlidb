/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { BaseColumn } from "../column/base";
import type { TableColumnRecord } from "./shared/column";

type CompositeIndexType = "index" | "primary" | "unique";

type CompositeIndexObject<
	TColumns extends readonly BaseColumn[] = readonly BaseColumn[],
> = {
	type: CompositeIndexType;
	columns: TColumns;
	name: string;
};

type AtLeastTwo<T> = readonly [T, T, ...T[]];

type ExtractColumnState<T> =
	T extends BaseColumn<infer _RName, infer RState> ? RState : never;

type DoColumnsAlreadyHavePrimaryKey<TColumns extends TableColumnRecord> =
	true extends ExtractColumnState<
		TColumns[keyof TColumns]
	>["indexMeta"]["isPrimaryKey"]
		? true
		: false;

type IsColumnNullable<TColumn> =
	ExtractColumnState<TColumn>["selectSurface"]["nullable"];

type AnyColumnNullable<TColumns extends readonly BaseColumn[]> =
	true extends IsColumnNullable<TColumns[number]> ? true : false;

interface ErrorMessage {
	primaryAndNullableIncompatibility: "🚨 Composite primary key index constraints cannot be enforced on nullable columns for simplicity. Choose between primary keys or nullability.";
	primaryKeyAlreadyExists: "🚨 A primary key already exists on the columns.";
	uniqueAndNullableIncompatibility: "🚨 Composite unique index constraints cannot be enforced on nullable columns for simplicity. Choose between uniqueness or nullability.";
}

type CompositeIndexCreateMethod<TAllowed extends BaseColumn> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns
	): CompositeIndexObject<TColumns>;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns]
	): CompositeIndexObject<TColumns>;
};

type CompositeIndexUniqueMethod<TAllowed extends BaseColumn> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns &
			(true extends AnyColumnNullable<TColumns>
				? ErrorMessage["uniqueAndNullableIncompatibility"]
				: {})
	): true extends AnyColumnNullable<TColumns>
		? ErrorMessage["uniqueAndNullableIncompatibility"]
		: CompositeIndexObject<TColumns>;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns]
	): true extends AnyColumnNullable<TColumns>
		? ErrorMessage["uniqueAndNullableIncompatibility"]
		: CompositeIndexObject<TColumns>;
};

type CompositeIndexPrimaryMethod<TAllowed extends BaseColumn> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns
	): true extends AnyColumnNullable<TColumns>
		? ErrorMessage["primaryAndNullableIncompatibility"]
		: CompositeIndexObject<TColumns>;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns]
	): true extends AnyColumnNullable<TColumns>
		? ErrorMessage["primaryAndNullableIncompatibility"]
		: CompositeIndexObject<TColumns>;
};

export type TableCompositeIndexCallback<TColumns extends TableColumnRecord> = (
	columns: TColumns,
	compositeIndexMethod: {
		/** Creates a regular composite / compound index between 2 or more columns. */
		index: CompositeIndexCreateMethod<TColumns[keyof TColumns]>;

		/** Creates a unique primary key-based composite / compound index between 2 or more columns.
		 *
		 * Won't work if a primary key already exists.
		 *
		 * NOTE: The uniqueness is calculated based off the individual columns, not the index tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
		 */
		primary: true extends DoColumnsAlreadyHavePrimaryKey<TColumns>
			? ErrorMessage["primaryKeyAlreadyExists"]
			: CompositeIndexPrimaryMethod<TColumns[keyof TColumns]>;

		/** Creates a unique composite / compound index between 2 or more columns.
		 *
		 * NOTE: The uniqueness is calculated based off the individual columns, not the index tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
		 */
		unique: CompositeIndexUniqueMethod<TColumns[keyof TColumns]>;
	},
) => ReadonlyArray<CompositeIndexObject>;
