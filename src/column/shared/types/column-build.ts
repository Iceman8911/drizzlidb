import type { Patch } from "@/shared/types/util";
import type { Column, ColumnBuilder } from "../../base";
import type { ColumnState } from "./column-shape";

type ReplaceColumnState<TColumn extends Column, TNewState> = Omit<
	TColumn,
	"~state"
> & { "~state": TNewState };

/**
 * Patches both `~state` AND `~column` so they stay in sync after chained calls
 * (`.nullable()`, `.default()`, `.computed()`, etc.).
 */
export type PatchColumnBuilderState<
	TBuilder extends ColumnBuilder,
	TPatch extends Partial<TPatchBase>,
	TPatchBase extends ColumnState = ColumnState,
> = Patch<
	TBuilder,
	{
		"~state": Patch<TBuilder["~state"], TPatch>;
		"~column": TBuilder["~column"] extends Column<string, string, infer _S>
			? ReplaceColumnState<
					TBuilder["~column"],
					Patch<TBuilder["~state"], TPatch>
				>
			: TBuilder["~column"];
	}
>;
