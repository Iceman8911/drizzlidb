import type { Column } from "@/column/base";
import type { TableColumnRecord } from "../../table/shared/types/column";

/** What specific columns to return?
 *
 * Like for a default select shape of `{ id: string, name: string, age: number }`, a custom one could be `{ age: number }` or `{ userId: string, name: string }`. Basically any variant of this as long as the **column** values match.
 */
export type QueryBuilderDataReturnShape<
	TColumnRecord extends TableColumnRecord,
> = Record<string, TColumnRecord[string]>;

/** Describes any valid argument to `.select()` / `.returning()` and represents any arbitrarily nested column schema for returning custom outputs */
export interface CustomDataReturnShapeColumnSchema<
	TColumn extends Column = Column,
> {
	readonly [name: string]: CustomDataReturnShapeColumnSchema | TColumn;
}
