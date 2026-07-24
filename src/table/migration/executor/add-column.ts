import type { StorageTableRow } from "@/adapter/base";
import { createMigrationError } from "@/shared/error";
import { isNotUndefined } from "@/shared/util";
import type { MigrationAddColumnOperation } from "../builder";
import type { MigrationOperationExecutor } from "./shared";

export const migrationAddColumnOperationExecutor: MigrationOperationExecutor<
	MigrationAddColumnOperation
> = ({
	op: {
		op: { backfiller, column },
	},
	row,
	table,
}): StorageTableRow => {
	const { name: columnName } = column;

	if (columnName in row) {
		throw createMigrationError(
			`Column '${columnName}' already exists in row for table '${table}'. This implies a migration mismatch`,
		);
	}

	const backfillValue =
		backfiller.type === "cb" ? backfiller.cb(row) : backfiller.val;

	const preparedInsertValue = column["~onInsert"](backfillValue);

	if (isNotUndefined(preparedInsertValue)) {
		row[columnName] = preparedInsertValue;

		return row;
	}

	return row;
};
