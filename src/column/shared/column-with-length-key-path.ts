import { Column } from "../base";
import type { ColumnWithKeyPath } from "./keypath";
import type { ColumnState } from "./types/column-shape";

export abstract class ColumnWithLength<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends ColumnState = ColumnState,
> extends Column<TTableName, TName, TState> {
	keyPath(keyPath: "length"): ColumnWithKeyPath<this, "length"> {
		return { column: this, keyPath };
	}
}
