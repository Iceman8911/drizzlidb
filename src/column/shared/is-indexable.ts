import { Column } from "../base";
import type { ColumnState } from "./types/column-shape";

export abstract class NonIndexableColumn<
	const TTableName extends string = string,
	const TName extends string = string,
	TState extends ColumnState = ColumnState,
> extends Column<TTableName, TName, TState> {
	override get "~isIndexable"(): boolean {
		return false;
	}
}

export abstract class CodecDependentIndexableColumn<
	const TTableName extends string = string,
	const TName extends string = string,
	TState extends ColumnState = ColumnState,
> extends Column<TTableName, TName, TState> {
	override get "~isIndexable"(): boolean {
		if (!this["~cfg"].codec) return false;

		return super["~isIndexable"];
	}
}
