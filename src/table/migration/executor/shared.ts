import type { StorageTableRow } from "@/adapter/base";
import type { TableColumnRecord } from "@/table/shared/column";
import type { MigrationOperation } from "../builder";

/** Any function that executes an operation on a row, with the column record schema, to produce a migrated row */
export type MigrationOperationExecutor<Operation extends MigrationOperation> = (
	operation: Operation,
	row: StorageTableRow,
	columns: TableColumnRecord,
) => StorageTableRow;
