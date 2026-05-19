/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { OrAll } from "type-fest";
import type { ColumnMutate } from "./column-mutate";
import type { ColumnPatch } from "./column-patch";
import type { ColumnShape } from "./column-shape";

/**
 * ColumnCanBe: type-level predicates used to decide whether a given
 * operation is valid for a builder state (true = allowed, false = not allowed).
 */
export namespace ColumnCanBe {
	export type Computed<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.Computed>
			? false
			: true;

	export type Nullable<TState extends ColumnShape.BaseColumnState> =
		true extends OrAll<
			[
				ColumnMutate.SatisfiesPatch<TState, ColumnPatch.Nullable>,
				ColumnMutate.SatisfiesPatch<TState, ColumnPatch.UniqueIdx>,
				ColumnMutate.SatisfiesPatch<TState, ColumnPatch.PrimaryIdx>,
			]
		>
			? false
			: true;

	export type Readonly<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.Readonly>
			? false
			: true;

	export type Default<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.Default>
			? false
			: true;

	export type Update<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.Update>
			? false
			: true;

	export type PrimaryIndex<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.PrimaryIdx>
			? false
			: true;

	export type RegularIndex<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.RegularIndex>
			? false
			: true;

	export type UniqueIndex<TState extends ColumnShape.BaseColumnState> =
		true extends ColumnMutate.SatisfiesPatch<TState, ColumnPatch.UniqueIdx>
			? false
			: true;
}
