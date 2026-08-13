import type { GenericObject } from "@/shared/types/util";

/** The shape of returned element(s) from a query involving a single table (no joins) */
export type SingleTableRowData = GenericObject;

/** The shape of returned element(s) from a query involving a multiple table (with joins).
 *
 * Each entry represents a table name, and the returned data for said query
 */
export interface MultiTableRowData {
	readonly [tableName: string]: GenericObject;
}

/** Either an object descirbing the row data of a single table or multiple tables (the data is namespaced the eable name) */
export type AnyTableRowData = SingleTableRowData | MultiTableRowData;
