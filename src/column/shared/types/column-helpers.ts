/** biome-ignore-all lint/complexity/noBannedTypes: <need to express empty objects> */

import type { And, Simplify, ValueOf } from "type-fest";
import type { Table } from "@/table";
import type { Column, ColumnBuilder } from "../../base";

type InferColumnInputType<TColumn extends Column> =
	TColumn["~state"]["inputType"];

type IsColumnNullable<TColumn extends Column> = TColumn["~state"]["isNullable"];

type IsColumnInsertRemoved<TColumn extends Column> =
	"absent" extends TColumn["~state"]["insertMode"] ? true : false;

type IsColumnInsertOptional<TColumn extends Column> =
	"optional" extends TColumn["~state"]["insertMode"] ? true : false;

/** Structuring the type as a single prop (or empty) object makes it easier to model partials (columns with default / onUpdate values / callbacks) or cases where inserts are inapplicable (like generated or computed columns) */
export type InferColumnInsertTypeAsObject<TColumn extends Column> =
	true extends IsColumnInsertRemoved<TColumn>
		? {}
		: true extends And<
					IsColumnNullable<TColumn>,
					IsColumnInsertOptional<TColumn>
				>
			? {
					[K in TColumn["name"]]?: InferColumnInputType<TColumn> | null;
				}
			: true extends IsColumnInsertOptional<TColumn>
				? {
						[K in TColumn["name"]]?: InferColumnInputType<TColumn>;
					}
				: true extends IsColumnNullable<TColumn>
					? {
							[K in TColumn["name"]]: InferColumnInputType<TColumn> | null;
						}
					: {
							[K in TColumn["name"]]: InferColumnInputType<TColumn>;
						};
export type InferColumnInsertType<TColumn extends Column> = ValueOf<
	InferColumnInsertTypeAsObject<TColumn>
>;

type InferColumnOutputType<TColumn extends Column> =
	TColumn["~state"]["inputType"];

export type InferColumnSelectTypeAsObject<TColumn extends Column> = Simplify<
	true extends IsColumnNullable<TColumn>
		? {
				[K in TColumn["name"]]: InferColumnOutputType<TColumn> | null;
			}
		: {
				[K in TColumn["name"]]: InferColumnOutputType<TColumn>;
			}
>;
export type InferColumnSelectType<TColumn extends Column> = ValueOf<
	InferColumnSelectTypeAsObject<TColumn>
>;

type IsColumnUpdateRemoved<TColumn extends Column> =
	"absent" extends TColumn["~state"]["updateMode"] ? true : false;

type IsColumnUpdateOptional<TColumn extends Column> =
	"optional" extends TColumn["~state"]["updateMode"] ? true : false;

/** Structuring the type as a single prop (or empty) object makes it easier to model partials (which are most updates) or cases where updates are inapplicable (like generated or computed columns) */
export type InferColumnUpdateTypeAsObject<TColumn extends Column> = Simplify<
	true extends IsColumnUpdateRemoved<TColumn>
		? {}
		: true extends And<
					IsColumnNullable<TColumn>,
					IsColumnUpdateOptional<TColumn>
				>
			? {
					[K in TColumn["name"]]?: InferColumnInputType<TColumn> | null;
				}
			: true extends IsColumnUpdateOptional<TColumn>
				? {
						[K in TColumn["name"]]?: InferColumnInputType<TColumn>;
					}
				: true extends IsColumnNullable<TColumn>
					? {
							[K in TColumn["name"]]: InferColumnInputType<TColumn> | null;
						}
					: {
							[K in TColumn["name"]]: InferColumnInputType<TColumn>;
						}
>;
export type InferColumnUpdateType<TColumn extends Column> = ValueOf<
	InferColumnUpdateTypeAsObject<TColumn>
>;

export type InferColumnTypeAsObject<
	TColumn extends Column,
	TMode extends "insert" | "select" | "update",
> = TMode extends "insert"
	? InferColumnInsertTypeAsObject<TColumn>
	: TMode extends "select"
		? InferColumnSelectTypeAsObject<TColumn>
		: InferColumnUpdateTypeAsObject<TColumn>;

export type InferColumnTypeAsValue<
	TColumn extends Column,
	TMode extends "insert" | "select" | "update",
> = ValueOf<InferColumnTypeAsObject<TColumn, TMode>>;

export type InferCombinedSelectTypeFromColumns<
	TDeps extends ReadonlyArray<Column>,
> = {
	readonly [K in keyof TDeps]: InferColumnSelectType<TDeps[K]>;
};

type _InferBuiltColumnType<
	TBuilder extends ColumnBuilder,
	TColumnKey extends string,
	TTableName extends string = string,
> = Omit<TBuilder["~column"], "name" | "~state"> & {
	name: TColumnKey;
	"~state": TBuilder["~state"];
} extends infer TColumn
	? TColumn extends Column
		? Omit<TColumn, "name" | "~state" | "table"> & {
				readonly name: TColumnKey;
				readonly table: Table<TTableName>;
				"~state": TBuilder["~state"];
			}
		: never
	: never;

export type InferBuiltColumnType<
	TBuilder extends ColumnBuilder,
	TColumnKey extends string,
	TTableName extends string = string,
> =
	_InferBuiltColumnType<TBuilder, TColumnKey, TTableName> extends Column
		? _InferBuiltColumnType<TBuilder, TColumnKey, TTableName>
		: never;

export type ResetColumnGenerics<TColumn extends Column> = ReturnType<
	TColumn["~builder"]["~build"]
>;
