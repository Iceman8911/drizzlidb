import type { ReadonlyDeep } from "type-fest";
import type {
	StorageAdapter,
	StorageTable,
	StorageTransaction,
} from "@/adapter/base";
import { getColumnFromColumnLike } from "@/column/base";
import { DrizzlidbError } from "@/error";
import {
	createInternalError,
	createInvalidSchemaError,
	createMigrationError,
} from "@/shared/error";
import {
	IDX_BUILDER_INITIALIZERS,
	IdxBuilderTypeEnum,
	type IdxName,
	type PrimaryKeyBuilderResult,
	type SecondaryKeyBuilderResult,
} from "@/table/index-builder";
import { ensureIndexesAndConstraintsExist } from "@/table/shared";
import type { TableColumnRecord } from "@/table/shared/types/column";
import { MIN_TABLE_VERSION, type Table } from "@/table/table";
import type {
	Migration,
	MigrationAddIndexOperation,
	MigrationDropColumnOperation,
	MigrationDropIndexOperation,
	MigrationOperation,
} from "../builder";
import { migrationAddColumnOperationExecutor } from "./add-column";
import { migrationDropColumnOperationExecutor } from "./drop-column";

type SecondaryKeyBuilderResultMap = ReadonlyMap<
	IdxName,
	ReadonlyDeep<SecondaryKeyBuilderResult>
>;

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: ReadonlyArray<Migration>;
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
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

	/** The finalized secodnary keys from adding / dropping indexes */
	evolvedSecondaryKeyMap: SecondaryKeyBuilderResultMap;

	/** An array of pairs of operations and the associated column record schema to work on */
	opSnapshots: ReadonlyArray<OperationSnapshot>;
}

type IndexOperationExecutor<
	Operation extends MigrationOperation = MigrationOperation,
> = (ctx: {
	adapter: StorageAdapter;
	columns: TableColumnRecord;
	op: Operation;
	primaryKey: PrimaryKeyBuilderResult;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
	table: string;
	trx: StorageTransaction;
}) => Promise<SecondaryKeyBuilderResultMap>;

const addIndexesDuringMigration: IndexOperationExecutor<
	MigrationAddIndexOperation
> = async ({
	adapter,
	secondaryKeyMap: _secondaryKeyMap,
	table,
	trx,
	columns,
	op: { op },
}) => {
	const secondaryKeysToAdd: SecondaryKeyBuilderResult[] = [];
	const secondaryKeyMap = new Map(_secondaryKeyMap);

	for (const idxBuilder of op(columns, IDX_BUILDER_INITIALIZERS)) {
		const builtIdx = idxBuilder["~build"]();

		if (builtIdx.type === IdxBuilderTypeEnum.PK)
			throw createInvalidSchemaError(
				`Primary key constraint with columns '${builtIdx.columnLikes.join(", ")}' cannot be added during migrations. See '.recreate()'`,
			);

		secondaryKeysToAdd.push(builtIdx);
		secondaryKeyMap.set(builtIdx.name, builtIdx);
	}

	await ensureIndexesAndConstraintsExist({
		adapter,
		secondaryKeys: secondaryKeysToAdd,
		table,
		trx,
	});

	return secondaryKeyMap;
};

const dropIndexesDuringMigration: IndexOperationExecutor<
	MigrationDropIndexOperation
> = async ({
	adapter,
	secondaryKeyMap: _secondaryKeyMap,
	table,
	trx,
	op: { op },
}) => {
	const sks = new Map(_secondaryKeyMap);

	await Promise.all(
		// Upgrade to iterator method code bruv
		[...op].map(async (idxName) => {
			sks.delete(idxName);

			await adapter.schema.deleteIndex({
				name: idxName,
				table,
				trx,
			});
		}),
	);

	return sks;
};

const dropIndexesFromColumnsDuringMigration: IndexOperationExecutor<
	MigrationDropColumnOperation
> = async ({
	adapter,
	columns,
	primaryKey,
	secondaryKeyMap,
	table,
	trx,
	op: { op },
}) => {
	const indexNamesToDrop = new Set<IdxName>();
	const { columnLikes: primaryKeyColumnLikes } = primaryKey;

	// Optimize this later if need be
	for (const columnName of op) {
		if (
			primaryKeyColumnLikes.some(
				(columnLike) => getColumnFromColumnLike(columnLike).name === columnName,
			)
		)
			throw createMigrationError(
				`Primary key with columns '${primaryKeyColumnLikes.join(", ")}' cannot be dropped`,
			);

		for (const {
			columnLikes: indexColumnLikes,
			name: idxName,
		} of secondaryKeyMap.values()) {
			if (
				indexColumnLikes.some(
					(columnLike) =>
						getColumnFromColumnLike(columnLike).name === columnName,
				)
			)
				indexNamesToDrop.add(idxName);
		}
	}

	return dropIndexesDuringMigration({
		adapter,
		columns,
		op: { op: indexNamesToDrop, type: "dropIndex" },
		primaryKey,
		secondaryKeyMap: secondaryKeyMap,
		table,
		trx,
	});
};

const migrateIndexesForOperation: IndexOperationExecutor = async ({
	op,
	...rest
}) => {
	switch (op.type) {
		case "dropColumn":
			return dropIndexesFromColumnsDuringMigration({ ...rest, op });
		case "addIndex":
			return addIndexesDuringMigration({ ...rest, op });
		case "dropIndex":
			return dropIndexesDuringMigration({ ...rest, op });
		case "alterColumn":
		case "renameColumn":
		case "addColumn":
			return rest.secondaryKeyMap;
		default:
			throw DrizzlidbError.fromNever(op);
	}
};

/** Do migration work that is independent of rows such as indexes, and return a list of other operations that must be run per row. */
const performPreliminaryWork = async ({
	adapter,
	migrations,
	primaryKey,
	secondaryKeyMap,
	table,
	trx,
}: PreliminaryWorkContext): Promise<PreliminaryWorkResult> => {
	const opSnapshots: OperationSnapshot[] = [];
	let evolvingColumnRecord: TableColumnRecord = { ...table.c };
	let evolvingSecondaryKeys: SecondaryKeyBuilderResultMap = secondaryKeyMap;

	for (const migration of migrations) {
		for (const op of migration) {
			const columns = evolvingColumnRecord;

			evolvingSecondaryKeys = await migrateIndexesForOperation({
				adapter,
				columns,
				op,
				primaryKey,
				secondaryKeyMap: evolvingSecondaryKeys,
				table: table.name,
				trx,
			});

			// row-dependent columns will be added to the snapshot for further processing, since this preliminary scan only iterates once (not per row)
			switch (op.type) {
				case "addIndex":
				case "dropIndex":
					break;

				case "dropColumn":
				case "alterColumn":
				case "addColumn":
				case "renameColumn": {
					opSnapshots.push({
						columns,
						op,
					});

					evolvingColumnRecord = evolveColumnRecordFromOperation(
						evolvingColumnRecord,
						op,
					);
					break;
				}

				default:
					throw DrizzlidbError.fromNever(op);
			}
		}
	}

	return {
		evolvedColumns: evolvingColumnRecord,
		evolvedSecondaryKeyMap: evolvingSecondaryKeys,
		opSnapshots,
	};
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
	sks: SecondaryKeyBuilderResultMap;
	version: number;
}

export const executeMigrations = async ({
	adapter,
	migrations,
	primaryKey,
	secondaryKeyMap,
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
		return {
			columns: originalColumns,
			sks: secondaryKeyMap,
			version: currentVersion,
		};

	if (currentVersion > versionToMigrateTo)
		throw createMigrationError(
			`Current table version (${currentVersion}) exceeds the migration version (${versionToMigrateTo}). Previous migrations may have been removed. Restore them before opening the database.`,
		);

	// No need to execute older migrations
	const pendingMigrations = migrations.slice(
		currentVersion - MIN_TABLE_VERSION,
	);

	const {
		evolvedColumns,
		evolvedSecondaryKeyMap: evolvedSks,
		opSnapshots,
	} = await performPreliminaryWork({
		adapter,
		migrations: pendingMigrations,
		primaryKey,
		secondaryKeyMap,
		table,
		trx,
	});

	await runMigrationOperationsOnTable(trx.table(tableName), opSnapshots);

	return {
		columns: evolvedColumns,
		sks: evolvedSks,
		version: versionToMigrateTo,
	};
};
