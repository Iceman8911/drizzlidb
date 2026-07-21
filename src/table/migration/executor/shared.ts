import type { StorageTableRow } from "@/adapter/base";
import type { TableColumnRecord } from "@/table/shared/types/column";
import type { MigrationOperation } from "../builder";

/** Any function that executes an operation on a row, with the column record schema, to produce a migrated row */
export type MigrationOperationExecutor<Operation extends MigrationOperation> =
	(ctx: {
		op: Operation;
		/** To minimize garbage, this can be mutated directly */
		row: StorageTableRow;
		columns: TableColumnRecord;
		table: string;
	}) => StorageTableRow;
