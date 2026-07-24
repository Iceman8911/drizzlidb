import type { StorageTableRow } from "@/adapter/base";
import type { MigrationDropColumnOperation } from "../builder";
import type { MigrationOperationExecutor } from "./shared";

export const migrationDropColumnOperationExecutor: MigrationOperationExecutor<
	MigrationDropColumnOperation
> = ({ op: { op: columnNamesToDrop }, row }) => {
	// `delete`ing data will tank perf in js
	const newRow: StorageTableRow = {};

	for (const columnName in row) {
		if (!columnNamesToDrop.has(columnName)) {
			newRow[columnName] = row[columnName];
		}
	}

	return newRow;
};
