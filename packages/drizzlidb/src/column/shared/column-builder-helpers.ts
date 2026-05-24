import { LIBRARY_NAME } from "../../shared/constants";
import type { BaseColumn, BaseColumnBuilder } from "../base";

export const ColumnBuilderHelper_getSymbolName = <TName extends string>(
	name: TName,
) => `${LIBRARY_NAME}:columnBuilder:${name}` as const;

/** Self-referencing constructor in the base builder class to always reference the right subclass */
export const ColumnBuilderHelper_Ctor = Symbol(
	ColumnBuilderHelper_getSymbolName("ctor"),
);
export type ColumnBuilderHelper_Ctor = typeof ColumnBuilderHelper_Ctor;

/** Internal config */
export const ColumnBuilderHelper_Config = Symbol(
	ColumnBuilderHelper_getSymbolName("config"),
);
export type ColumnBuilderHelper_Config = typeof ColumnBuilderHelper_Config;

/** Error messages */
export const ColumnBuilderHelper_Err = Symbol(
	ColumnBuilderHelper_getSymbolName("err"),
);
export type ColumnBuilderHelper_Err = typeof ColumnBuilderHelper_Err;

/** Randomly genned name if needed */
export const ColumnBuilderHelper_RandName = Symbol(
	ColumnBuilderHelper_getSymbolName("randName"),
);
export type ColumnBuilderHelper_RandName = typeof ColumnBuilderHelper_RandName;

/** Internal type-only state */
export const ColumnBuilderHelper_State = Symbol(
	ColumnBuilderHelper_getSymbolName("state"),
);
export type ColumnBuilderHelper_State = typeof ColumnBuilderHelper_State;

/** Internal factory method to reduce repetition */
export const ColumnBuilderHelper_Factory = Symbol(
	ColumnBuilderHelper_getSymbolName("factory"),
);
export type ColumnBuilderHelper_Factory = typeof ColumnBuilderHelper_Factory;

/** Internal helper for constructing finalized columns */
export const ColumnBuilderHelper_Build = Symbol(
	ColumnBuilderHelper_getSymbolName("build"),
);
export type ColumnBuilderHelper_Build = typeof ColumnBuilderHelper_Build;

/** Internal readonly column type */
export const ColumnBuilderHelper_Type = Symbol(
	ColumnBuilderHelper_getSymbolName("type"),
);
export type ColumnBuilderHelper_Type = typeof ColumnBuilderHelper_Type;

/** Internal helper for throwing errors */
export const ColumnBuilderHelper_Throw = Symbol(
	ColumnBuilderHelper_getSymbolName("throw"),
);
export type ColumnBuilderHelper_Throw = typeof ColumnBuilderHelper_Throw;

export type ColumnBuilderHelper_GetBuiltColumnType<
	TBuilder extends BaseColumnBuilder,
	TColumnKey extends string,
> = BaseColumn<TColumnKey, TBuilder[ColumnBuilderHelper_State]>;
