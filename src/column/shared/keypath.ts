import type { Column } from "../base";

export interface ColumnWithKeyPath<
	TColumn extends Column & KeyPathableColumn = Column & KeyPathableColumn,
	TKeyPath extends string = string,
> {
	column: TColumn;

	/** Typically used for indexes or queries */
	keyPath: TKeyPath;
}

export interface KeyPathableColumn {
	/** Validates a given idb-style keypath on the type level
	 *
	 * @returns an object containing both the column and keypath
	 */
	keyPath(keyPath: string): ColumnWithKeyPath;
}
