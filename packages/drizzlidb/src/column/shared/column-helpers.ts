/** biome-ignore-all lint/complexity/noBannedTypes: <need to express empty objects> */
import type { And, Simplify, ValueOf } from "type-fest";
import { LIBRARY_NAME } from "../../shared/constants";
import type { Satisfies } from "../../shared/types/util";
import type { BaseColumn } from "../base";
import type { ColumnShape_SurfacePresence } from "./types/column-shape";

export const ColumnHelper_getSymbolName = <TName extends string>(name: TName) =>
	`${LIBRARY_NAME}:column:${name}` as const;

export const ColumnHelper_State = Symbol(ColumnHelper_getSymbolName("state"));
export type ColumnHelper_State = typeof ColumnHelper_State;

export const ColumnHelper_Config = Symbol(ColumnHelper_getSymbolName("config"));
export type ColumnHelper_Config = typeof ColumnHelper_Config;

export const ColumnHelper_Type = Symbol(ColumnHelper_getSymbolName("type"));
export type ColumnHelper_Type = typeof ColumnHelper_Type;

type ColumnHelper_StateOf<TColumn extends BaseColumn> = TColumn extends {
	[ColumnHelper_State]: infer TState;
}
	? TState
	: never;

type IsColumnInsertRemoved<TColumn extends BaseColumn> =
	Satisfies<
		"removed",
		ColumnShape_SurfacePresence
	> extends ColumnHelper_StateOf<TColumn>["insertSurface"]["presence"]
		? true
		: false;
type IsColumnInsertOptional<TColumn extends BaseColumn> =
	Satisfies<
		"optional",
		ColumnShape_SurfacePresence
	> extends ColumnHelper_StateOf<TColumn>["insertSurface"]["presence"]
		? true
		: false;
type IsColumnInsertNullable<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["insertSurface"]["nullable"];
type IsColumnInsertNullableAndOptional<TColumn extends BaseColumn> = And<
	IsColumnInsertNullable<TColumn>,
	IsColumnInsertOptional<TColumn>
>;

type InferInsertType<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["insertSurface"]["valueType"];
/** Structuring the type as a single prop (or empty) object makes it easier to model partials (columns with default / onUpdate values / callbacks) or cases where inserts are inapplicable (like generated or computed columns) */
export type ColumnHelper_InferInsertObjectType<TColumn extends BaseColumn> =
	Simplify<
		true extends IsColumnInsertRemoved<TColumn>
			? {}
			: true extends IsColumnInsertNullableAndOptional<TColumn>
				? {
						[K in TColumn["name"]]?: InferInsertType<TColumn> | null;
					}
				: true extends IsColumnInsertOptional<TColumn>
					? {
							[K in TColumn["name"]]?: InferInsertType<TColumn>;
						}
					: true extends IsColumnInsertNullable<TColumn>
						? {
								[K in TColumn["name"]]: InferInsertType<TColumn> | null;
							}
						: {
								[K in TColumn["name"]]: InferInsertType<TColumn>;
							}
	>;

type IsColumnSelectOptional<TColumn extends BaseColumn> =
	Satisfies<
		"optional",
		ColumnShape_SurfacePresence
	> extends ColumnHelper_StateOf<TColumn>["selectSurface"]["presence"]
		? true
		: false;
type IsColumnSelectNullable<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["selectSurface"]["nullable"];
type IsColumnSelectNullableAndOptional<TColumn extends BaseColumn> = And<
	IsColumnSelectNullable<TColumn>,
	IsColumnSelectOptional<TColumn>
>;

type InferSelectType<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["selectSurface"]["valueType"];
type InferSelectValue<TColumn extends BaseColumn> = ValueOf<
	TColumn["$infer"]["select"]
>;
/** For consistency with the others */
export type ColumnHelper_InferSelectObjectType<TColumn extends BaseColumn> =
	Simplify<
		true extends IsColumnSelectNullableAndOptional<TColumn>
			? {
					[K in TColumn["name"]]?: InferSelectType<TColumn> | null;
				}
			: true extends IsColumnSelectOptional<TColumn>
				? {
						[K in TColumn["name"]]?: InferSelectType<TColumn>;
					}
				: true extends IsColumnSelectNullable<TColumn>
					? {
							[K in TColumn["name"]]: InferSelectType<TColumn> | null;
						}
					: {
							[K in TColumn["name"]]: InferSelectType<TColumn>;
						}
	>;

type IsColumnUpdateRemoved<TColumn extends BaseColumn> =
	Satisfies<
		"removed",
		ColumnShape_SurfacePresence
	> extends ColumnHelper_StateOf<TColumn>["updateSurface"]["presence"]
		? true
		: false;
type IsColumnUpdateNullable<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["updateSurface"]["nullable"];

type InferUpdateType<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["updateSurface"]["valueType"];
/** Structuring the type as a single prop (or empty) object makes it easier to model partials (which are most updates) or cases where updates are inapplicable (like generated or computed columns) */
export type ColumnHelper_InferUpdateObjectType<TColumn extends BaseColumn> =
	Simplify<
		true extends IsColumnUpdateRemoved<TColumn>
			? {}
			: true extends IsColumnUpdateNullable<TColumn>
				? {
						[K in TColumn["name"]]?: InferUpdateType<TColumn> | null;
					}
				: {
						[K in TColumn["name"]]?: InferUpdateType<TColumn>;
					}
	>;

export type ColumnHelper_MapColumnsToSelectValues<
	TDeps extends ReadonlyArray<BaseColumn>,
> = {
	readonly [K in keyof TDeps]: InferSelectValue<TDeps[K]>;
};

export type ColumnHelper_InferDbType<TColumn extends BaseColumn> =
	ColumnHelper_StateOf<TColumn>["other"]["dbType"];
