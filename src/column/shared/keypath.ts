import type { Column } from "../base";

export interface ColumnWithKeyPath<
	TColumn extends Column = Column,
	TKeyPath extends string = string,
> {
	column: TColumn & KeyPathableColumn;

	/** Typically used for indexes or queries */
	keyPath: TKeyPath;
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
