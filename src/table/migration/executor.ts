import type {
	StorageAdapter,
	StorageTable,
	StorageTableRow,
	StorageTransaction,
} from "@/adapter/base";
import {
	type Column,
	getColumnFromColumnLike,
	getKeyPathFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import * as Result from "@/result";
import { createInternalError, createMigrationError } from "@/shared/error";
import type { Satisfies } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	createIdxName,
	IDX_BUILDER_INITIALIZERS,
	IdxBuilderTypeEnum,
	type IdxName,
	type PrimaryKeyBuilderResult,
	type SecondaryKeyBuilderResult,
} from "@/table/index-builder";
import { ensureIndexesAndConstraintsExist } from "@/table/shared";
import type { TableColumnRecord } from "@/table/shared/types/column";
import { MIN_TABLE_VERSION, type Table } from "@/table/table";
import { InternalTableEnum } from "../internal/enum";
import { getInternalTable } from "../internal/schema";
import {
	resolveColumnValueInTableRow,
	resolveTableRowForSelection,
} from "../shared/row-resolution";
import type {
	Migration,
	MigrationAddColumnOperation,
	MigrationAlterColumnOperation,
	MigrationDropColumnOperation,
	MigrationOperation,
	MigrationRenameColumnOperation,
} from "./builder";
import {
	compareMigrationOperationHash,
	hashMigrationOperation,
	type MigrationHash,
	type MigrationOperationHash,
} from "./hash";

type SecondaryKeyBuilderResultMap = ReadonlyMap<
	IdxName,
	Readonly<SecondaryKeyBuilderResult>
>;

interface MigrationContext {
	adapter_: StorageAdapter;
	migrations_: ReadonlyArray<Migration>;
	primaryKey_: Readonly<PrimaryKeyBuilderResult>;
	secondaryKeyMap_: SecondaryKeyBuilderResultMap;
	table_: Table;
	trx_: StorageTransaction;
	verifyHash_: boolean;
}

type RowDependentMigrationOperation = Exclude<
	MigrationOperation,
	{
		type: Satisfies<
			"addIndex" | "dropIndex" | "renameIndex",
			MigrationOperation["type"]
		>;
	}
>;

// This doesn't do any validation
export const evolveColumnRecordFromOperation = (
	columnRecord: Readonly<TableColumnRecord>,
	{ op, type }: MigrationOperation,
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

			// Same column renames should no-op
			if (oldName === newName) return columnRecord;

			if (columnRecord[newName])
				throw createMigrationError(
					`Cannot rename column '${oldName}' to '${newName}' since the new name already exists`,
				);

			const { [oldName]: column, ...otherColumns } = columnRecord;

			if (!column)
				throw createInternalError(
					`Column '${oldName}' is missing in its schema. Existing columns are ${Object.keys(otherColumns)}`,
				);

			return {
				...otherColumns,
				[newName]: column["~clone"](column.table, newName),
			};
		}
		// These don't alter the column record
		case "addIndex":
		case "dropIndex":
		case "renameIndex":
			return columnRecord;
		default:
			throw DrizzlidbError.fromNever(type);
	}
};

interface SharedMigrationHashContext {
	/** The initial column record from before any migrations were applied */
	columnRecord_: Readonly<TableColumnRecord>;

	/** All the previous migrations */
	migrations_: ReadonlyArray<Migration>;
}

interface PreviousMigrationHashVerificationContext
	extends SharedMigrationHashContext {
	/** A persisted list of hashes to compare against */
	hashes_: ReadonlyArray<MigrationHash>;
}

const verifyHashForPreviousMigrations = ({
	columnRecord_: columnRecord,
	hashes_: hashes,
	migrations_: migrations,
}: PreviousMigrationHashVerificationContext): void => {
	const migrationCount = migrations.length,
		hashCount = hashes.length;

	let evolvingColumnRecord = { ...columnRecord };

	if (migrationCount !== hashCount)
		throw createMigrationError(
			`A previous migration was added or removed and the total is inconsistent with the hash count. Expected '${hashCount}', got '${migrationCount}'.`,
		);

	for (let i = 0; i < migrationCount; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
		const migration = migrations[i]!;
		// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
		const persistedMigrationHash = hashes[i]!;

		const operationCount = migration.length,
			persistedOperationHashCount = persistedMigrationHash.length;

		if (operationCount !== persistedOperationHashCount)
			throw createMigrationError(
				`Inconsistent operation count in migration #${i + 1} at index '${i}'. Expected '${persistedOperationHashCount}', got ${operationCount}`,
			);

		for (let j = 0; j < operationCount; j++) {
			// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
			const operation = migration[j]!;
			// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
			const persistedOperationHash = persistedMigrationHash[j]!;
			const operationHash = hashMigrationOperation(
				operation,
				evolvingColumnRecord,
			);

			const hashComparisonResult = compareMigrationOperationHash(
				persistedOperationHash,
				operationHash,
			);

			if (Result.isErr(hashComparisonResult)) {
				const offset = hashComparisonResult.error;

				throw createMigrationError(`Migration operation hash mismatch,
					expected '${persistedOperationHash}',
					got '${operationHash}',
					hash mismatch found at offset '${offset}'`);
			}

			evolvingColumnRecord = evolveColumnRecordFromOperation(
				evolvingColumnRecord,
				operation,
			);
		}
	}
};

interface OperationSnapshot {
	/** Expected column strucutre before the operation starts */
	columnRecord_: TableColumnRecord;

	/** Operation to run */
	operation_: RowDependentMigrationOperation;
}

interface PreliminaryWorkResult {
	/** The final column record schema as result of successfully completing all migrations */
	evolvedColumnRecord_: TableColumnRecord;

	/** The finalized secondary keys from adding / dropping indexes */
	evolvedSecondaryKeyMap_: SecondaryKeyBuilderResultMap;

	/** Resolved migration hashes */
	hashes_: ReadonlyArray<MigrationHash>;

	/** The indexes to drop first, and those to add later */
	indexDiff_: SecondaryKeyDiff;

	/** An array of pairs of operations and the associated column record schema to work on */
	operationSnapshots_: ReadonlyArray<OperationSnapshot>;
}

/** True if any of `columnLikes` resolves to one of `columnNames`. */
const columnLikesIncludeAny = (
	columnLikes: ReadonlyArray<ColumnLike>,
	columnNames: ReadonlySet<string>,
): boolean =>
	columnLikes.some((columnLike) =>
		columnNames.has(getColumnFromColumnLike(columnLike).name),
	);

const renameColumnLikeIfMatchingOldName = (
	columnLike: ColumnLike,
	oldName: string,
	newName: string,
): ColumnLike => {
	const column = getColumnFromColumnLike(columnLike);

	if (column.name !== oldName) return columnLike;

	const keyPath = getKeyPathFromColumnLike(columnLike);

	const renamedColumn = column["~clone"](column.table, newName);

	return keyPath
		? ({ column: renamedColumn, keyPath } as ColumnLike)
		: renamedColumn;
};

/** Rewires a column-like to the altered column instance if it matches by name. */
const alterColumnLikeIfMatchingColumnName = (
	columnLike: ColumnLike,
	columnName: string,
	newColumn: Column,
): ColumnLike => {
	const column = getColumnFromColumnLike(columnLike);

	if (column.name !== columnName) return columnLike;

	const keyPath = getKeyPathFromColumnLike(columnLike);

	return keyPath ? ({ column: newColumn, keyPath } as ColumnLike) : newColumn;
};

/** Whether indexes on an altered column can be kept:
 * - same `~type`,
 * - not computed,
 * - neither Json/Custom/Blob/etc, and
 * - preserves its codec (where applicable). */
export const shouldPreserveIndexForAlteredColumnInMigration = (
	oldColumn: Column,
	newColumn: Column,
): boolean => {
	if (oldColumn["~type"] !== newColumn["~type"]) return false;

	return newColumn["~isIndexable"];
};

interface DesiredSecondaryKey {
	/** If `true`, signifies this index entry has been modified in some way from the original */
	dirty?: true;

	idx: SecondaryKeyBuilderResult;
}

type DesiredSecondaryKeyMap = ReadonlyMap<IdxName, DesiredSecondaryKey>;

const createDesiredSecondaryKeysFromIndexes = (
	indexes: SecondaryKeyBuilderResultMap,
): DesiredSecondaryKeyMap => {
	const desired = new Map<IdxName, DesiredSecondaryKey>();

	for (const [k, v] of indexes) {
		desired.set(k, { idx: v });
	}

	return desired;
};

const extractIndexesFromDesiredSecondaryKeys = (
	desired: DesiredSecondaryKeyMap,
): SecondaryKeyBuilderResultMap => {
	const indexes = new Map<IdxName, SecondaryKeyBuilderResult>();

	for (const [k, v] of desired) {
		indexes.set(k, v.idx);
	}

	return indexes;
};

interface EvolveDesiredIndexesForOperation {
	columns: TableColumnRecord;
	desired: DesiredSecondaryKeyMap;
	op: MigrationOperation;
	pk: Readonly<PrimaryKeyBuilderResult>;
}

const getIndexCombinedColumnNames = (index: AnyIdxBuilderResult): string =>
	index.columnLikes
		.map((columnLike) => getColumnFromColumnLike(columnLike).name)
		.join(", ");

const evolveDesiredIndexesForOperation = ({
	columns: columnRecord,
	desired: _desiredSecondaryKeys,
	op: { op: operation, type: operationType },
	pk: primaryKey,
}: EvolveDesiredIndexesForOperation): DesiredSecondaryKeyMap => {
	const desiredSecondaryKeys = new Map(_desiredSecondaryKeys);
	const primaryKeyColumnLikes = primaryKey.columnLikes;

	switch (operationType) {
		case "dropIndex": {
			for (const name of operation) {
				desiredSecondaryKeys.delete(name);
			}

			return desiredSecondaryKeys;
		}

		case "addIndex": {
			for (const builder of operation(columnRecord, IDX_BUILDER_INITIALIZERS)) {
				const builtIdx = builder["~build"]();

				if (builtIdx.type === IdxBuilderTypeEnum.PK)
					throw createMigrationError(
						`Primary key with columns '${getIndexCombinedColumnNames(builtIdx)}' cannot be added during migrations. See '.recreate()'`,
					);

				const builtIdxName = builtIdx.name;

				if (desiredSecondaryKeys.has(builtIdxName))
					throw createMigrationError(
						`Index '${builtIdxName}' for columns ${getIndexCombinedColumnNames(builtIdx)} already exists and cannot be overwritten. Drop it first`,
					);

				desiredSecondaryKeys.set(builtIdxName, { dirty: true, idx: builtIdx });
			}
			return desiredSecondaryKeys;
		}

		case "renameIndex": {
			const { newName, oldName } = operation;

			// Same index renames should no-op
			if (oldName === newName) return desiredSecondaryKeys;

			if (desiredSecondaryKeys.has(newName))
				throw createMigrationError(
					`Cannot rename index '${oldName}' to '${newName}' since the new name already exists`,
				);

			const indexToRename = desiredSecondaryKeys.get(oldName)?.idx;

			if (!indexToRename)
				throw createMigrationError(`Cannot rename missing index '${oldName}'`);

			desiredSecondaryKeys.delete(oldName);

			desiredSecondaryKeys.set(newName, {
				dirty: true,
				idx: {
					...indexToRename,
					name: createIdxName(newName),
				},
			});

			return desiredSecondaryKeys;
		}

		case "dropColumn": {
			if (columnLikesIncludeAny(primaryKeyColumnLikes, operation))
				throw createMigrationError(
					`Primary key with columns '${getIndexCombinedColumnNames(primaryKey)}' cannot be dropped. See '.recreate()'`,
				);

			for (const {
				idx: { columnLikes, name: indexName },
			} of desiredSecondaryKeys.values()) {
				if (columnLikesIncludeAny(columnLikes, operation)) {
					desiredSecondaryKeys.delete(indexName);
				}
			}
			return desiredSecondaryKeys;
		}

		case "renameColumn": {
			const { newName, oldName } = operation;

			// Same column renames should no-op
			if (oldName === newName) return desiredSecondaryKeys;

			const nameSet = new Set([oldName]);

			if (columnLikesIncludeAny(primaryKeyColumnLikes, nameSet))
				throw createMigrationError(
					`Primary key with columns '${getIndexCombinedColumnNames(primaryKey)}' cannot be altered. See '.recreate()'`,
				);

			for (const [indexName, desiredKey] of desiredSecondaryKeys) {
				const desiredKeyColumnLikes = desiredKey.idx.columnLikes;

				if (columnLikesIncludeAny(desiredKeyColumnLikes, nameSet)) {
					const [first, ...rest] = desiredKeyColumnLikes;

					desiredSecondaryKeys.set(indexName, {
						dirty: true,
						idx: {
							...desiredKey.idx,
							columnLikes: [
								renameColumnLikeIfMatchingOldName(first, oldName, newName),
								...rest.map((cl) =>
									renameColumnLikeIfMatchingOldName(cl, oldName, newName),
								),
							],
						},
					});
				}
			}

			return desiredSecondaryKeys;
		}

		case "alterColumn": {
			const { column: newColumn } = operation;
			const { name: columnName } = newColumn;
			const oldColumn = columnRecord[columnName];

			if (!oldColumn)
				throw createMigrationError(
					`Column '${columnName}' doesn't exist in evolving schema. Only columns '${Object.keys(columnRecord).join(", ")}' exist.`,
				);

			const columnNameSet = new Set([columnName]);

			if (columnLikesIncludeAny(primaryKeyColumnLikes, columnNameSet))
				throw createMigrationError(
					`Primary key with columns '${getIndexCombinedColumnNames(primaryKey)}' cannot be altered. See '.recreate()'`,
				);

			const shouldRecreate = shouldPreserveIndexForAlteredColumnInMigration(
				oldColumn,
				newColumn,
			);

			for (const { idx: index } of desiredSecondaryKeys.values()) {
				const { columnLikes, name: indexName } = index;

				if (columnLikesIncludeAny(columnLikes, columnNameSet)) {
					if (shouldRecreate) {
						const [first, ...rest] = columnLikes;

						desiredSecondaryKeys.set(indexName, {
							dirty: true,
							idx: {
								...index,
								columnLikes: [
									alterColumnLikeIfMatchingColumnName(
										first,
										columnName,
										newColumn,
									),
									...rest.map((cl) =>
										alterColumnLikeIfMatchingColumnName(
											cl,
											columnName,
											newColumn,
										),
									),
								],
							},
						});
					} else desiredSecondaryKeys.delete(indexName);
				}
			}
			return desiredSecondaryKeys;
		}

		case "addColumn":
			return desiredSecondaryKeys;

		default:
			throw DrizzlidbError.fromNever(operationType);
	}
};

interface SecondaryKeyDiff {
	/** Indexes to create, after per-row data migration */
	readonly toCreate: SecondaryKeyBuilderResultMap;

	/** Indexes to remove, before per-row data migration */
	readonly toDrop: ReadonlySet<IdxName>;
}

const reconcileIndexDiff = (
	initial: SecondaryKeyBuilderResultMap,
	desired: DesiredSecondaryKeyMap,
): SecondaryKeyDiff => {
	const allNames = new Set<IdxName>([...initial.keys(), ...desired.keys()]);
	const toDrop = new Set<IdxName>();
	const toCreate = new Map<IdxName, Readonly<SecondaryKeyBuilderResult>>();

	for (const name of allNames) {
		const oldSpec = initial.get(name);
		const newSpec = desired.get(name);

		if (!oldSpec && newSpec) {
			toCreate.set(name, newSpec.idx);
		} else if (oldSpec && !newSpec) {
			toDrop.add(name);
		} else if (oldSpec && newSpec) {
			if (newSpec.dirty) {
				toDrop.add(name);
				toCreate.set(name, newSpec.idx);
			}
		}
	}

	return { toCreate, toDrop };
};

type PreliminaryWorkContext = Omit<MigrationContext, "adapter_" | "trx_">;

/** PURE: migrates column record and indexes (no adapter calls). */
const performPreliminaryPendingMigrationWork = ({
	migrations_,
	primaryKey_,
	secondaryKeyMap_,
	table_,
	verifyHash_,
}: PreliminaryWorkContext): PreliminaryWorkResult => {
	const opSnapshots: OperationSnapshot[] = [];
	const migrationHashes: MigrationHash[] = [];
	let evolvingColumnRecord: TableColumnRecord = { ...table_.c };
	let evolvingDesiredSecondaryKeys: DesiredSecondaryKeyMap =
		createDesiredSecondaryKeysFromIndexes(secondaryKeyMap_);

	for (const migration of migrations_) {
		const migrationHash: MigrationOperationHash[] = [];

		for (const op of migration) {
			const columns = evolvingColumnRecord;

			if (verifyHash_) migrationHash.push(hashMigrationOperation(op, columns));

			evolvingDesiredSecondaryKeys = evolveDesiredIndexesForOperation({
				columns,
				desired: evolvingDesiredSecondaryKeys,
				op,
				pk: primaryKey_,
			});

			switch (op.type) {
				case "addIndex":
				case "dropIndex":
				case "renameIndex":
					break;

				case "dropColumn":
				case "alterColumn":
				case "addColumn":
				case "renameColumn":
					opSnapshots.push({ columnRecord_: columns, operation_: op });
					evolvingColumnRecord = evolveColumnRecordFromOperation(
						evolvingColumnRecord,
						op,
					);
					break;

				default:
					throw DrizzlidbError.fromNever(op);
			}
		}

		migrationHashes.push(migrationHash);
	}

	return {
		evolvedColumnRecord_: evolvingColumnRecord,
		evolvedSecondaryKeyMap_: extractIndexesFromDesiredSecondaryKeys(
			evolvingDesiredSecondaryKeys,
		),
		hashes_: migrationHashes,
		indexDiff_: reconcileIndexDiff(
			secondaryKeyMap_,
			evolvingDesiredSecondaryKeys,
		),
		operationSnapshots_: opSnapshots,
	};
};

/** Any function that executes an operation on a row, with the column record schema, to produce a migrated row */
type RowOperationExecutor<Operation extends MigrationOperation> = (ctx: {
	operation_: Operation;
	/** To minimize garbage, this can be mutated directly */
	row_: StorageTableRow;
	columnRecord_: TableColumnRecord;
}) => StorageTableRow;

const executeAddColumnOperation: RowOperationExecutor<
	MigrationAddColumnOperation
> = ({
	columnRecord_: columns,
	operation_: {
		op: { backfiller, column },
	},
	row_: row,
}): StorageTableRow => {
	const { name: columnName, table } = column;

	if (columnName in row) {
		throw createMigrationError(
			`Column '${columnName}' already exists in row for table '${table}'. This implies a migration mismatch. Column addition aborted`,
		);
	}

	const backfillValue =
		backfiller.type === "cb"
			? backfiller.cb(resolveTableRowForSelection(row, columns))
			: backfiller.val;

	const preparedInsertValue = column["~onInsert"](backfillValue);

	if (isNotUndefined(preparedInsertValue)) {
		row[columnName] = preparedInsertValue;
	}

	return row;
};

const executeDropColumnOperation: RowOperationExecutor<
	MigrationDropColumnOperation
> = ({ operation_: { op: columnNamesToDrop }, row_: row }) => {
	// `delete`ing data will tank perf in js
	const newRow: StorageTableRow = {};

	for (const columnName in row) {
		if (!columnNamesToDrop.has(columnName)) {
			newRow[columnName] = row[columnName];
		}
	}

	return newRow;
};

const executeAlterColumnOperation: RowOperationExecutor<
	MigrationAlterColumnOperation
> = ({
	columnRecord_: columns,
	operation_: {
		op: { column: newColumn, transform },
	},
	row_: row,
}) => {
	const {
		name: columnName,
		"~cfg": { computation: newColumnComputation },
		table,
	} = newColumn;
	const oldColumn = columns[columnName];

	if (!oldColumn)
		throw createMigrationError(
			`Column '${columnName}' is missing in a row in table '${table}'. Column alteration aborted`,
		);

	const { [columnName]: _, ...rest } = row;

	// Computed columns derive at read time; the old value is discarded.
	if (newColumnComputation) {
		return rest;
	}

	const columnValue = resolveColumnValueInTableRow(oldColumn, row);

	const transformedValue = transform ? transform(columnValue) : columnValue;

	const preparedInsertValue = newColumn["~onInsert"](transformedValue);

	if (isNotUndefined(preparedInsertValue))
		rest[columnName] = preparedInsertValue;

	return rest;
};

const executeRenameColumnOperation: RowOperationExecutor<
	MigrationRenameColumnOperation
> = ({
	operation_: {
		op: { newName, oldName },
	},
	row_: row,
}) => {
	const { [oldName]: columnValue, ...rest } = row;

	if (isNotUndefined(columnValue)) {
		rest[newName] = columnValue;
	}

	return rest;
};

/** Iterates each row in the table, executing every migration operation per row, then writes the row back into the table */
const runMigrationOperationsOnTable = async (
	table: StorageTable,
	opSnapshots: ReadonlyArray<OperationSnapshot>,
): Promise<void> => {
	if (!opSnapshots.length) return;

	for await (const { value: row } of table.scan()) {
		// We can freely mutate this since it's cloned from the table anyway
		let migratedRow = row;

		for (const { columnRecord_: columnRecord, operation_: op } of opSnapshots) {
			switch (op.type) {
				case "addColumn":
					migratedRow = executeAddColumnOperation({
						columnRecord_: columnRecord,
						operation_: op,
						row_: migratedRow,
					});
					break;
				case "dropColumn":
					migratedRow = executeDropColumnOperation({
						columnRecord_: columnRecord,
						operation_: op,
						row_: migratedRow,
					});
					break;
				case "alterColumn":
					migratedRow = executeAlterColumnOperation({
						columnRecord_: columnRecord,
						operation_: op,
						row_: migratedRow,
					});
					break;
				case "renameColumn":
					migratedRow = executeRenameColumnOperation({
						columnRecord_: columnRecord,
						operation_: op,
						row_: migratedRow,
					});
					break;

				default:
					throw DrizzlidbError.fromNever(op);
			}
		}

		await table.put(migratedRow);
	}
};

export interface RehashMigrationsFromScratchContext
	extends SharedMigrationHashContext {}

/** Recomputes hashes for ALL migrations from current source and persists them as a new baseline.
 * This does NOT verify already-applied migrations, rather, it trusts the current code as the source of truth.
 * Intended for the `false → true` transition where no prior hashes exist.
 */
export const rehashMigrationsFromScratch = ({
	columnRecord_: columnRecord,
	migrations_: migrations,
}: RehashMigrationsFromScratchContext): ReadonlyArray<MigrationHash> => {
	const migrationHashes: MigrationHash[] = [];

	let evolvingColumnRecord = { ...columnRecord };

	for (const migration of migrations) {
		const migrationHash: MigrationOperationHash[] = [];

		for (const operation of migration) {
			migrationHash.push(
				hashMigrationOperation(operation, evolvingColumnRecord),
			);

			evolvingColumnRecord = evolveColumnRecordFromOperation(
				evolvingColumnRecord,
				operation,
			);
		}

		migrationHashes.push(migrationHash);
	}

	return migrationHashes;
};

interface MigrationExecutionResult {
	columnRecord_: TableColumnRecord;
	secondaryKeyMap_: SecondaryKeyBuilderResultMap;
	version_: number;
}

export const executeMigrations = async ({
	adapter_: adapter,
	migrations_: allMigrations,
	primaryKey_: primaryKey,
	secondaryKeyMap_: secondaryKeyMap,
	table_: table,
	trx_: trx,
	verifyHash_: verifyHash,
}: MigrationContext): Promise<MigrationExecutionResult> => {
	const { c: originalColumnRecord, name: tableName } = table;

	const internalMetadataTable = getInternalTable(
		InternalTableEnum.TableMeta,
		trx,
	);

	const {
		migrationHashes: persistedMigrationHashes,
		verifyMigration: persistedMigrationVerificationSetting,
		version: persistedVersion,
	} = (await internalMetadataTable.get(tableName)) ?? {
		appliedAtMs: 0,
		libraryVersion: 1,
		migrationHashes: [],
		name: tableName,
		verifyMigration: verifyHash,
		version: MIN_TABLE_VERSION,
	};

	const migrationListIndexToContinueFrom = persistedVersion - MIN_TABLE_VERSION;

	// Verifying previous hashes is only relevant if the previous setting and the current one are both true, otherwise we explicitly should not / there's no point in doing so
	if (verifyHash && persistedMigrationVerificationSetting) {
		verifyHashForPreviousMigrations({
			columnRecord_: originalColumnRecord,
			hashes_: persistedMigrationHashes,
			// Get all "previous" migrations
			migrations_: allMigrations.slice(0, migrationListIndexToContinueFrom),
		});
	}

	const versionToMigrateTo = MIN_TABLE_VERSION + allMigrations.length;

	const didVerifySettingChange =
		persistedMigrationVerificationSetting !== verifyHash;

	// No work to do
	if (versionToMigrateTo === persistedVersion && !didVerifySettingChange)
		return {
			columnRecord_: originalColumnRecord,
			secondaryKeyMap_: secondaryKeyMap,
			version_: persistedVersion,
		};

	if (persistedVersion > versionToMigrateTo)
		throw createMigrationError(
			`Current table version (${persistedVersion}) exceeds the migration version (${versionToMigrateTo}). Previous migrations may have been removed. Restore them before opening the database.`,
		);

	// No need to execute older migrations
	const pendingMigrations = allMigrations.slice(
		migrationListIndexToContinueFrom,
	);

	const {
		indexDiff_: { toCreate, toDrop },
		evolvedColumnRecord_: evolvedColumnRecord,
		evolvedSecondaryKeyMap_: evolvedSecondaryKeyMap,
		hashes_: newlyComputedMigrationHashes,
		operationSnapshots_: operationSnapshots,
	} = performPreliminaryPendingMigrationWork({
		migrations_: pendingMigrations,
		primaryKey_: primaryKey,
		secondaryKeyMap_: secondaryKeyMap,
		table_: table,
		verifyHash_: verifyHash,
	});

	// Drop affected indexes, migrate rows, then recreate indexes.
	await Promise.all(
		[...toDrop].map((name) =>
			adapter.schema.deleteIndex({ name, table: tableName, trx }),
		),
	);

	await runMigrationOperationsOnTable(trx.table(tableName), operationSnapshots);

	await ensureIndexesAndConstraintsExist({
		adapter,
		secondaryKeys: toCreate.values(),
		table: tableName,
		trx,
	});

	let finalizedMigrationHashes: ReadonlyArray<MigrationHash> = [];

	// No need to verify anything so we can clobber the field
	if (!verifyHash) finalizedMigrationHashes = [];
	// true -> true, so we need to preserve both changes
	else if (persistedMigrationVerificationSetting && verifyHash)
		finalizedMigrationHashes = [
			...persistedMigrationHashes,
			...newlyComputedMigrationHashes,
		];
	// false -> true, so rebuild the entire migration graph from scratch
	else if (!persistedMigrationVerificationSetting && verifyHash)
		finalizedMigrationHashes = rehashMigrationsFromScratch({
			columnRecord_: originalColumnRecord,
			migrations_: allMigrations,
		});

	await internalMetadataTable.put({
		appliedAtMs: Date.now(),
		libraryVersion: 1,
		migrationHashes: finalizedMigrationHashes,
		name: tableName,
		verifyMigration: verifyHash,
		version: versionToMigrateTo,
	});

	return {
		columnRecord_: evolvedColumnRecord,
		secondaryKeyMap_: evolvedSecondaryKeyMap,
		version_: versionToMigrateTo,
	};
};
