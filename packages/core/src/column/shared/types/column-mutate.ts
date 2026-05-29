/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type { BaseColumnBuilder } from "repo/column/base";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_BaseColumnStatePatch,
} from "repo/column/shared/types/column-shape";
import type { Merge } from "type-fest";

/**
 * Mutate: helpers for creating and comparing partial/updated column state.
 */
export type ColumnMutate_SatisfiesPatch<
	TState extends ColumnShape_BaseColumnState,
	TPatch extends ColumnShape_BaseColumnStatePatch,
> = TState extends TPatch ? true : false;

export type ColumnMutate_ApplyPatchToState<
	TState extends ColumnShape_BaseColumnState,
	TPatch extends ColumnShape_BaseColumnStatePatch,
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
export type ColumnMutate_WithPatch<
	TBuilder extends BaseColumnBuilder,
	TPatch extends ColumnShape_BaseColumnStatePatch,
> = Omit<TBuilder, "~state"> & {
	readonly ["~state"]: ColumnMutate_ApplyPatchToState<
		TBuilder["~state"],
		TPatch
	>;
};
