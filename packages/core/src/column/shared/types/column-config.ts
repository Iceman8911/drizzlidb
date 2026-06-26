/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type { Promisable } from "type-fest";
import type { BaseColumn } from "../../base";
import type {
	ColumnIndexTypeEnum,
	NonCompositeColumnIndexTypeEnum,
} from "../enum";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_ColumnSurface,
	ColumnShape_SurfacePresence,
} from "./column-shape";
import type { StorageSchemaIndexLikeOptions } from "@repo/adapter/base";

/**
 * ColumnConfig: computed or convenience types derived from ColumnShape
 */
export type ColumnConfig_HasPresence<
	TSurface extends ColumnShape_ColumnSurface,
	TOption extends ColumnShape_SurfacePresence,
> = TSurface["presence"] extends TOption ? true : false;

type ColumnConfig_MaybeNull<
	TType,
	TSurface extends ColumnShape_ColumnSurface,
> = true extends TSurface["nullable"] ? TType | null : NonNullable<TType>;

export interface ColumnConfigIdxData {
	/** Index name */
	name: string;

	/** An optional path for columns that store object-like values with indexable properties.
	 *
	 * Like the size and dateModified of a File
	 */
	path?: string;

	type: NonCompositeColumnIndexTypeEnum;
}

/**
 * Describes the runtime config shape stored on
 * builders; it's derived from a `Shape.ColumnState` parameter.
 */
export type ColumnConfig_BaseColumnBuilder<
	TState extends ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> = Partial<
	Readonly<{
		/** Metadata related to creating indexes.
		 *
		 * For columns that store primitives, at most one value will exist. Multiple values are for cases where the user intends to index multiple nested properties of object-like values, like arbitrary json.
		 */
		idxs: [ColumnConfigIdxData, ...ColumnConfigIdxData[]];

		/** Column data type */
		type: StorageSchemaIndexLikeOptions["type"];

		defaultVal:
			| ColumnConfig_MaybeNull<
					TState["insertSurface"]["valueType"],
					TState["insertSurface"]
			  >
			| (() => ColumnConfig_MaybeNull<
					TState["insertSurface"]["valueType"],
					TState["insertSurface"]
			  >);
		updater:
			| ColumnConfig_MaybeNull<
					TState["updateSurface"]["valueType"],
					TState["updateSurface"]
			  >
			| (() => ColumnConfig_MaybeNull<
					TState["updateSurface"]["valueType"],
					TState["updateSurface"]
			  >);
		validator: Array<
			(
				val: ColumnConfig_MaybeNull<
					TState["insertSurface"]["valueType"],
					TState["insertSurface"]
				>,
			) => Promisable<boolean | string>
		>;
		computation: () => {
			/** Dependent columns to derive values with */
			deps: ReadonlyArray<BaseColumn>;

			/** Callback that is executed to get the column's value. */
			cb: (
				...depValues: never[]
			) => Promisable<
				ColumnConfig_MaybeNull<
					TState["selectSurface"]["valueType"],
					TState["selectSurface"]
				>
			>;
		};

		isNullable: boolean;
		isReadonly: boolean;
	}>
>;
