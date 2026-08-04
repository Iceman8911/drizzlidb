import type { ValueOf } from "type-fest";
import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import type { TableColumnRecord } from "../../table/shared/types/column";

/** What specific columns to return?
 *
 * Like for a default select shape of `{ id: string, name: string, age: number }`, a custom one could be `{ age: number }` or `{ userId: string, name: string }`. Basically any variant of this as long as the column values match.
 */
export type QueryBuilderSelectReturnShape<
	TColumnRecord extends TableColumnRecord,
> = Record<string, ValueOf<TColumnRecord>>;

export type QueryTransactionOrAdapter =
	| Readonly<{ type: "trx"; trx: StorageTransaction }>
	| Readonly<{ type: "adapter"; adapter: StorageAdapter }>;
