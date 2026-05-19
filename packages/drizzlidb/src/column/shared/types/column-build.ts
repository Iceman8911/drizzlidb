/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Typre flexibilty stuff with generics> */
import type { Tagged } from "type-fest";
import type { BaseColumnBuilder } from "../../base";
import type { ColumnBuilderHelper } from "../column-builder-helpers";
import type { ColumnMutate } from "./column-mutate";
import type { ColumnPatch } from "./column-patch";

/**
 * ColumnBuild: helpers that apply `Transition` shapes to `BaseColumnBuilder` types
 */
export namespace ColumnBuild {
	/**
	 * Brand: apply a type-level brand to the builder's insertSurface/selectSurface/updateSurface
	 * types. This is a purely compile-time marker to help make types unique.
	 */
	export type Brand<
		TBuilder extends BaseColumnBuilder,
		TBrand extends string,
	> = ColumnMutate.WithPatch<
		TBuilder,
		{
			insertSurface: {
				valueType: Tagged<
					TBuilder[ColumnBuilderHelper.State]["insertSurface"]["valueType"],
					TBrand
				>;
			};
			selectSurface: {
				valueType: Tagged<
					TBuilder[ColumnBuilderHelper.State]["selectSurface"]["valueType"],
					TBrand
				>;
			};
			updateSurface: {
				valueType: Tagged<
					TBuilder[ColumnBuilderHelper.State]["updateSurface"]["valueType"],
					TBrand
				>;
			};
		}
	>;

	export type Computed<TBuilder extends BaseColumnBuilder> =
		ColumnMutate.WithPatch<TBuilder, ColumnPatch.Computed>;

	export type Default<TBuilder extends BaseColumnBuilder> =
		ColumnMutate.WithPatch<TBuilder, ColumnPatch.Default>;

	export type RegularIdx<
		TBuilder extends BaseColumnBuilder,
		TIdxName extends string = string,
	> = ColumnMutate.WithPatch<TBuilder, ColumnPatch.RegularIndex<TIdxName>>;

	export type Nullable<TBuilder extends BaseColumnBuilder> =
		ColumnMutate.WithPatch<TBuilder, ColumnPatch.Nullable>;

	export type PrimaryIdx<
		TBuilder extends BaseColumnBuilder,
		TIdxName extends string = string,
	> = ColumnMutate.WithPatch<TBuilder, ColumnPatch.PrimaryIdx<TIdxName>>;

	export type Readonly<TBuilder extends BaseColumnBuilder> =
		ColumnMutate.WithPatch<TBuilder, ColumnPatch.Readonly>;

	export type Update<TBuilder extends BaseColumnBuilder> =
		ColumnMutate.WithPatch<TBuilder, ColumnPatch.Update>;

	export type UniqueIdx<
		TBuilder extends BaseColumnBuilder,
		TIdxName extends string = string,
	> = ColumnMutate.WithPatch<TBuilder, ColumnPatch.UniqueIdx<TIdxName>>;
}
