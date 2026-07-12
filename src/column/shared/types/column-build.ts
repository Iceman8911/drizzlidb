import type { Patch } from "@/shared/types/util";
import type { ColumnBuilder } from "../../base";
import type { ColumnState } from "./column-shape";

export type PatchColumnBuilderState<
	TBuilder extends ColumnBuilder,
	TPatch extends Partial<TPatchBase>,
	TPatchBase extends ColumnState = ColumnState,
> = Patch<TBuilder, { "~state": Patch<TBuilder["~state"], TPatch> }>;
