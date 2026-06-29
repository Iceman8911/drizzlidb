import type { ColumnBuilder } from "../../base";
import type { ColumnState } from "./column-shape";

type Patch<TState, TPatch> = Omit<TState, keyof TPatch> & TPatch;

export type PatchColumnBuilderState<
	TBuilder extends ColumnBuilder,
	TPatch extends Partial<TPatchBase>,
	TPatchBase extends ColumnState = ColumnState,
> = Patch<TBuilder, { "~state": Patch<TBuilder["~state"], TPatch> }>;
