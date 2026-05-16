/** biome-ignore-all lint/complexity/noBannedTypes: <need to express empty objects> */
import type { And, Simplify, ValueOf } from "type-fest";
import { LIBRARY_NAME } from "../../shared/constants";
import type { Satisfies } from "../../shared/types/util";
import type { BaseColumn } from "../base";
import type { ColumnShape } from "./types/column-shape";

export namespace ColumnHelper {
	export const getSymbolName = <TName extends string>(name: TName) =>
		`${LIBRARY_NAME}:column:${name}` as const;

	export const State = Symbol(getSymbolName("state"));
	export type State = typeof State;

	export const Config = Symbol(getSymbolName("config"));
	export type Config = typeof Config;

	export const Type = Symbol(getSymbolName("type"));
	export type Type = typeof Type;

	type IsColumnInsertRemoved<TColumn extends BaseColumn> =
		Satisfies<
			"removed",
			ColumnShape.SurfacePresence
		> extends TColumn[State]["insertSurface"]["presence"]
			? true
			: false;
	type IsColumnInsertOptional<TColumn extends BaseColumn> =
		Satisfies<
			"optional",
			ColumnShape.SurfacePresence
		> extends TColumn[State]["insertSurface"]["presence"]
			? true
			: false;
	type IsColumnInsertNullable<TColumn extends BaseColumn> =
		TColumn[State]["insertSurface"]["nullable"];
	type IsColumnInsertNullableAndOptional<TColumn extends BaseColumn> = And<
		IsColumnInsertNullable<TColumn>,
		IsColumnInsertOptional<TColumn>
	>;

	type InferInsertType<TColumn extends BaseColumn> =
		TColumn[State]["insertSurface"]["valueType"];
	/** Structuring the type as a single prop (or empty) object makes it easier to model partials (columns with default / onUpdate values / callbacks) or cases where inserts are inapplicable (like generated or computed columns) */
	export type InferInsertObjectType<TColumn extends BaseColumn> = Simplify<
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
			ColumnShape.SurfacePresence
		> extends TColumn[State]["selectSurface"]["presence"]
			? true
			: false;
	type IsColumnSelectNullable<TColumn extends BaseColumn> =
		TColumn[State]["selectSurface"]["nullable"];
	type IsColumnSelectNullableAndOptional<TColumn extends BaseColumn> = And<
		IsColumnSelectNullable<TColumn>,
		IsColumnSelectOptional<TColumn>
	>;

	type InferSelectType<TColumn extends BaseColumn> =
		TColumn[State]["selectSurface"]["valueType"];
	type InferSelectValue<TColumn extends BaseColumn> = ValueOf<
		TColumn["$infer"]["select"]
	>;
	/** For consistency with the others */
	export type InferSelectObjectType<TColumn extends BaseColumn> = Simplify<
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
			ColumnShape.SurfacePresence
		> extends TColumn[State]["updateSurface"]["presence"]
			? true
			: false;
	type IsColumnUpdateNullable<TColumn extends BaseColumn> =
		TColumn[State]["updateSurface"]["nullable"];

	type InferUpdateType<TColumn extends BaseColumn> =
		TColumn[State]["updateSurface"]["valueType"];
	/** Structuring the type as a single prop (or empty) object makes it easier to model partials (which are most updates) or cases where updates are inapplicable (like generated or computed columns) */
	export type InferUpdateObjectType<TColumn extends BaseColumn> = Simplify<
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

	export type MapColumnsToSelectValues<
		TDeps extends ReadonlyArray<BaseColumn>,
	> = {
		readonly [K in keyof TDeps]: InferSelectValue<TDeps[K]>;
	};

	export type InferDbType<TColumn extends BaseColumn> =
		TColumn[State]["other"]["dbType"];
}
