import type {
	AdapterCompatibleValue,
	AdapterValidKeyEnum,
	GetIndexablePathsFromObject,
	GetTypeAtPathInObject,
} from "@repo/adapter/shared";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { OrAll, TypedArray } from "type-fest";
import type { Column } from "../base";

export interface ColumnWithKeyPath {
	column: Column & KeyPathableColumn;

	/** Typically used for indexes or queries */
	keyPath: string;
}

/** Either a column or an object containing a column and it's keypath and data type at the keypath  */
export type ColumnLike = Column | ColumnWithKeyPath;

export interface KeyPathableColumn {
	/** Validates a given idb-style keypath on the type level
	 *
	 * @returns an object containing both the column and keypath
	 */
	keyPath(keyPath: string): ColumnWithKeyPath;
}
