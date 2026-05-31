import type { ValueOf } from "type-fest";
import type { TableColumnRecord } from "../../table/shared/column";

/** What specific columns to return?
 *
 * Like for a default select shape of `{ id: string, name: string, age: number }`, a custom one could be `{ age: number }` or `{ userId: string, name: string }`. Basically any variant of this as long as the column values match
 */
export type QueryBuilderSelectReturnShape<
	TColumnRecord extends TableColumnRecord,
> = Record<string, ValueOf<TColumnRecord>>;
