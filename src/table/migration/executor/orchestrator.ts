import type {
	StorageAdapter,
	StorageTable,
	StorageTransaction,
} from "@/adapter/base";
import { DrizzlidbError } from "@/error";
import {
	createInternalError,
	createInvalidSchemaError,
	createMigrationError,
} from "@/shared/error";
import {
	IDX_BUILDER_INITIALIZERS,
	IdxBuilderTypeEnum,
	type SecondaryKeyBuilderResult,
} from "@/table/index-builder";
import { ensureIndexesAndConstraintsExist } from "@/table/shared";
import type { TableColumnRecord } from "@/table/shared/types/column";
import { MIN_TABLE_VERSION, type Table } from "@/table/table";
import type {
	Migration,
	MigrationAddIndexOperation,
	MigrationDropIndexOperation,
	MigrationOperation,
} from "../builder";
import { migrationAddColumnOperationExecutor } from "./add-column";
import { migrationDropColumnOperationExecutor } from "./drop-column";

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: ReadonlyArray<Migration>;
	table: Table;
	trx: StorageTransaction;
}

type RowDependentMigrationOperation = Exclude<
	MigrationOperation,
	{ type: "addIndex" | "dropIndex" }
>;

// This doesn't do any validation
const evolveColumnRecordFromOperation = (
	columnRecord: Readonly<TableColumnRecord>,
	{ op, type }: RowDependentMigrationOperation,
): TableColumnRecord => {
	switch (type) {
		case "addColumn":
		case "alterColumn": {
			const { column } = op;

			return {
				...columnRecord,
				[column.name]: column,
			};
		}
		case "dropColumn": {
			const clone = { ...columnRecord };

			for (const columnName of op) {
				delete clone[columnName];
			}

			return clone;
		}
		case "renameColumn": {
			const { newName, oldName } = op;

			const { [oldName]: column, ...otherColumns } = columnRecord;

			if (!column)
				throw createInternalError(
					`Column '${oldName}' is missing in its schema. Existing columns are ${Object.keys(otherColumns)}`,
				);

			return { ...otherColumns, [newName]: column };
		}
		default:
			throw DrizzlidbError.fromNever(type);
	}
};

interface PreliminaryWorkContext extends MigrationContext {}

interface OperationSnapshot {
	columns: TableColumnRecord;
	op: RowDependentMigrationOperation;
}

interface PreliminaryWorkResult {
	/** The final column record schema as result of successfully completing all migrations */
	evolvedColumns: TableColumnRecord;

	/** An array of pairs of operations and the associated column record schema to work on */
	opSnapshots: ReadonlyArray<OperationSnapshot>;
}

interface IndexOperationContext {
	adapter: StorageAdapter;
	table: string;
	trx: StorageTransaction;
}

const addIndexesDuringMigration = async (
	{ op }: MigrationAddIndexOperation,
	{ adapter, table: tableName, trx }: IndexOperationContext,
	columns: TableColumnRecord,
): Promise<void> => {
	const secondaryKeys: SecondaryKeyBuilderResult[] = [];

	for (const idxBuilder of op(columns, IDX_BUILDER_INITIALIZERS)) {
		const builtIdx = idxBuilder["~build"]();

		if (builtIdx.type === IdxBuilderTypeEnum.PK)
			throw createInvalidSchemaError(
				`Primary key constraint with columns '${builtIdx.columnLikes.join(", ")}' cannot be added during migrations. See '.recreate()'`,
			);

		secondaryKeys.push(builtIdx);
	}

	await ensureIndexesAndConstraintsExist({
		adapter,
		secondaryKeys,
		table: tableName,
		trx,
	});
};

const dropIndexesDuringMigration = async (
	{ op }: MigrationDropIndexOperation,
	{ adapter, table: tableName, trx }: IndexOperationContext,
): Promise<void> => {
	await Promise.all(
		op.map((idxName) =>
			adapter.schema.deleteIndex({
				name: idxName,
				table: tableName,
				trx,
			}),
		),
	);
};

/** Do migration work that is independent of rows such as indexes, and return a list of other operations that must be run per row. */
const performPreliminaryWork = async ({
	adapter,
	migrations,
	table: { name: tableName, c: columns },
	trx,
}: PreliminaryWorkContext): Promise<PreliminaryWorkResult> => {
	const opSnapshots: OperationSnapshot[] = [];
	let evolvingColumnRecord: TableColumnRecord = { ...columns };

	for (const migration of migrations) {
		for (const operation of migration) {
			switch (operation.type) {
				case "addIndex":
					await addIndexesDuringMigration(
						operation,
						{ adapter, table: tableName, trx },
						evolvingColumnRecord,
					);
					break;
				case "dropIndex":
					await dropIndexesDuringMigration(operation, {
						adapter,
						table: tableName,
						trx,
					});
					break;

				case "addColumn":
				case "dropColumn":
				case "alterColumn":
				case "renameColumn":
					opSnapshots.push({
						columns: evolvingColumnRecord,
						op: operation,
					});

					evolvingColumnRecord = evolveColumnRecordFromOperation(
						evolvingColumnRecord,
						operation,
					);
					break;

				default:
					throw DrizzlidbError.fromNever(operation);
			}
		}
	}

	return { evolvedColumns: evolvingColumnRecord, opSnapshots };
};

/** Iterates each row in the table, executing every migration operation per row, then writes the row back into the table */
const runMigrationOperationsOnTable = async (
	table: StorageTable,
	opSnapshots: ReadonlyArray<OperationSnapshot>,
): Promise<void> => {
	for await (const { primaryKey, value: row } of table.scan()) {
		// We can freely mutate this since it's cloned from the table anyway
		let migratedRow = row;

		for (const { columns, op } of opSnapshots) {
			const tableName = table.name;

			switch (op.type) {
				case "addColumn":
					migratedRow = migrationAddColumnOperationExecutor({
						columns,
						op,
						row,
						table: tableName,
					});
					break;
				case "dropColumn":
					migratedRow = migrationDropColumnOperationExecutor({
						columns,
						op,
						row,
						table: tableName,
					});
					break;
				case "alterColumn":
				case "renameColumn":
					break;

				default:
					throw DrizzlidbError.fromNever(op);
			}
		}

		await table.put(migratedRow, primaryKey);
	}
};

interface MigrationExecutionResult {
	columns: TableColumnRecord;
	version: number;
}

export const executeMigrations = async ({
	adapter,
	migrations,
	table,
	trx,
}: MigrationContext): Promise<MigrationExecutionResult> => {
	const {
		columns: originalColumns,
		name: tableName,
		version: currentVersion,
	} = table;

	const versionToMigrateTo = MIN_TABLE_VERSION + migrations.length;

	if (versionToMigrateTo === currentVersion)
		return { columns: originalColumns, version: currentVersion };

	if (currentVersion > versionToMigrateTo)
		throw createMigrationError(
			`Current table version (${currentVersion}) exceeds the migration version (${versionToMigrateTo}). Previous migrations may have been removed. Restore them before opening the database.`,
		);

	// No need to execute older migrations
	const pendingMigrations = migrations.slice(
		currentVersion - MIN_TABLE_VERSION,
	);

	const { evolvedColumns, opSnapshots } = await performPreliminaryWork({
		adapter,
		migrations: pendingMigrations,
		table,
		trx,
	});

	await runMigrationOperationsOnTable(trx.table(tableName), opSnapshots);

	return { columns: evolvedColumns, version: versionToMigrateTo };
};
