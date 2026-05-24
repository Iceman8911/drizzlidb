/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Typre flexibilty stuff with generics> */
import type { Tagged } from "type-fest";
import type { BaseColumnBuilder } from "../../base";
import type { ColumnBuilderHelper_State } from "../column-builder-helpers";
import type { ColumnMutate_WithPatch } from "./column-mutate";
import type {
	ColumnPatch_Computed,
	ColumnPatch_Default,
	ColumnPatch_Nullable,
	ColumnPatch_PrimaryIdx,
	ColumnPatch_Readonly,
	ColumnPatch_RegularIndex,
	ColumnPatch_UniqueIdx,
	ColumnPatch_Update,
} from "./column-patch";

/**
 * ColumnBuild: helpers that apply `Transition` shapes to `BaseColumnBuilder` types
 */
/**
 * Brand: apply a type-level brand to the builder's insertSurface/selectSurface/updateSurface
 * types. This is a purely compile-time marker to help make types unique.
 */
export type ColumnBuild_Brand<
	TBuilder extends BaseColumnBuilder,
	TBrand extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		insertSurface: {
			valueType: Tagged<
				TBuilder[ColumnBuilderHelper_State]["insertSurface"]["valueType"],
				TBrand
			>;
		};
		selectSurface: {
			valueType: Tagged<
				TBuilder[ColumnBuilderHelper_State]["selectSurface"]["valueType"],
				TBrand
			>;
		};
		updateSurface: {
			valueType: Tagged<
				TBuilder[ColumnBuilderHelper_State]["updateSurface"]["valueType"],
				TBrand
			>;
		};
	}
>;

export type ColumnBuild_Computed<TBuilder extends BaseColumnBuilder> =
	ColumnMutate_WithPatch<TBuilder, ColumnPatch_Computed>;

export type ColumnBuild_Default<TBuilder extends BaseColumnBuilder> =
	ColumnMutate_WithPatch<TBuilder, ColumnPatch_Default>;

export type ColumnBuild_RegularIdx<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string = string,
> = ColumnMutate_WithPatch<TBuilder, ColumnPatch_RegularIndex<TIdxName>>;

export type ColumnBuild_Nullable<TBuilder extends BaseColumnBuilder> =
	ColumnMutate_WithPatch<TBuilder, ColumnPatch_Nullable>;

export type ColumnBuild_PrimaryIdx<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string = string,
> = ColumnMutate_WithPatch<TBuilder, ColumnPatch_PrimaryIdx<TIdxName>>;

export type ColumnBuild_Readonly<TBuilder extends BaseColumnBuilder> =
	ColumnMutate_WithPatch<TBuilder, ColumnPatch_Readonly>;

export type ColumnBuild_Update<TBuilder extends BaseColumnBuilder> =
	ColumnMutate_WithPatch<TBuilder, ColumnPatch_Update>;

export type ColumnBuild_UniqueIdx<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string = string,
> = ColumnMutate_WithPatch<TBuilder, ColumnPatch_UniqueIdx<TIdxName>>;
