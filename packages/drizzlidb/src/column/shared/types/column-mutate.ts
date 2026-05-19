/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { Merge } from "type-fest";
import type { BaseColumnBuilder } from "../../base";
import type { ColumnBuilderHelper } from "../column-builder-helpers";
import type { ColumnShape } from "./column-shape";

/**
 * Mutate: helpers for creating and comparing partial/updated column state.
 */
export namespace ColumnMutate {
	export type SatisfiesPatch<
		TState extends ColumnShape.BaseColumnState,
		TPatch extends ColumnShape.BaseColumnStatePatch,
	> = TState extends TPatch ? true : false;

	export type ApplyPatchToState<
		TState extends ColumnShape.BaseColumnState,
		TPatch extends ColumnShape.BaseColumnStatePatch,
	> = {
		[K in keyof TState]: K extends keyof TPatch
			? K extends keyof TState
				? TState[K] extends object
					? TPatch[K] extends object
						? Merge<TState[K], TPatch[K]>
						: TPatch[K]
					: TPatch[K]
				: TPatch[K]
			: TState[K];
	};

	/**
	 * Replace a builder's compile-time state with `TPatch`, producing a new builder type used by chained API calls.
	 */
	export type WithPatch<
		TBuilder extends BaseColumnBuilder,
		TPatch extends ColumnShape.BaseColumnStatePatch,
	> = Omit<TBuilder, typeof ColumnBuilderHelper.State> & {
		readonly [ColumnBuilderHelper.State]: ApplyPatchToState<
			TBuilder[ColumnBuilderHelper.State],
			TPatch
		>;
	};
}
