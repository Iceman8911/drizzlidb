import type { Column } from "../base";

export interface ColumnAndKeyPath {
	column: Column & ColumnWithPathMethod;

	/** Typically used for indexes or queries */
	path: string;
}

export interface ColumnWithPathMethod {
	/** Validates a given idb-style keypath on the type level
	 *
	 * @returns an object containing both the column and keypath
	 */
	path(keyPath: string): ColumnAndKeyPath;
}
