import type { StorageSchemaColumnType } from "@repo/adapter/base";
import type { Column } from "../../base";
import type { NonCompositeColumnIndexTypeEnum } from "../enum";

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

type ValueOrCallback =
	| { kind: "val"; val: unknown }
	| { kind: "cb"; cb: () => unknown };

export type ColumninputType = StorageSchemaColumnType;

export interface ColumnConfig {
	computation?: () => {
		/** Dependent columns to derive values with */
		deps: ReadonlyArray<Column>;

		/** Callback that is executed to get the column's value. */
		cb: (...depValues: unknown[]) => unknown;
	};

	defaultVal?: ValueOrCallback;

	/** Metadata related to creating indexes.
	 *
	 * For columns that store primitives, at most one value will exist. Multiple values are for cases where the user intends to index multiple nested properties of object-like values, like arbitrary json.
	 */
	idxs?: ColumnConfigIdxData[];

	isNullable?: boolean;

	isReadonly?: boolean;

	/** Column data type
	 *
	 * Should be overriden as `required` in sub class implementations.
	 */
	type: ColumninputType;

	updater?: ValueOrCallback;

	validators?: ReadonlyArray<(val: unknown) => boolean | string>;
}
