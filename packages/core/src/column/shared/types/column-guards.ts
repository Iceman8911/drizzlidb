/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type { ColumnMutate_SatisfiesPatch } from "repo/column/shared/types/column-mutate";
import type {
	ColumnPatch_Computed,
	ColumnPatch_Default,
	ColumnPatch_Nullable,
	ColumnPatch_PrimaryIdx,
	ColumnPatch_Readonly,
	ColumnPatch_RegularIndex,
	ColumnPatch_UniqueIdx,
	ColumnPatch_Update,
} from "repo/column/shared/types/column-patch";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import type { OrAll } from "type-fest";

/**
 * ColumnCanBe: type-level predicates used to decide whether a given
 * operation is valid for a builder state (true = allowed, false = not allowed).
 */
export type ColumnCanBe_Computed<TState extends ColumnShape_BaseColumnState> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_Computed>
		? false
		: true;

export type ColumnCanBe_Nullable<TState extends ColumnShape_BaseColumnState> =
	true extends OrAll<
		[
			ColumnMutate_SatisfiesPatch<TState, ColumnPatch_Nullable>,
			ColumnMutate_SatisfiesPatch<TState, ColumnPatch_UniqueIdx>,
			ColumnMutate_SatisfiesPatch<TState, ColumnPatch_PrimaryIdx>,
		]
	>
		? false
		: true;

export type ColumnCanBe_Readonly<TState extends ColumnShape_BaseColumnState> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_Readonly>
		? false
		: true;

export type ColumnCanBe_Default<TState extends ColumnShape_BaseColumnState> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_Default>
		? false
		: true;

export type ColumnCanBe_Update<TState extends ColumnShape_BaseColumnState> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_Update>
		? false
		: true;

export type ColumnCanBe_PrimaryIndex<
	TState extends ColumnShape_BaseColumnState,
> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_PrimaryIdx>
		? false
		: true;

export type ColumnCanBe_RegularIndex<
	TState extends ColumnShape_BaseColumnState,
> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_RegularIndex>
		? false
		: true;

export type ColumnCanBe_UniqueIndex<
	TState extends ColumnShape_BaseColumnState,
> =
	true extends ColumnMutate_SatisfiesPatch<TState, ColumnPatch_UniqueIdx>
		? false
		: true;
