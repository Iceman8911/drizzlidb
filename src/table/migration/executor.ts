import type { ReadonlyDeep } from "type-fest";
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
import type { ColumnLike } from "@/column/shared/keypath";
import { DrizzlidbError } from "@/error";
import * as Result from "@/result";
import { ColumnTypeEnum } from "@/shared/column";
import { createInternalError, createMigrationError } from "@/shared/error";
import { isNotUndefined } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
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
import { resolveColumnInTableRow, resolveTableRow } from "../shared/row";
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
	ReadonlyDeep<SecondaryKeyBuilderResult>
>;

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: ReadonlyArray<Migration>;
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
	table: Table;
	trx: StorageTransaction;
	verifyHash: boolean;
}

type RowDependentMigrationOperation = Exclude<
	MigrationOperation,
	{ type: "addIndex" | "dropIndex" }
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
			return columnRecord;
		default:
			throw DrizzlidbError.fromNever(type);
	}
};

interface SharedMigrationHashContext {
	/** The initial column record from before any migrations were applied */
	columnRecord: Readonly<TableColumnRecord>;

	/** All the previous migrations */
	migrations: ReadonlyArray<Migration>;
}

interface PreviousMigrationHashVerificationContext
	extends SharedMigrationHashContext {
	/** A persisted list of hashes to compare against */
	hashes: ReadonlyArray<MigrationHash>;
}

const verifyHashForPreviousMigrations = ({
	columnRecord,
	hashes,
	migrations,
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
	columns: TableColumnRecord;

	/** Operation to run */
	op: RowDependentMigrationOperation;
}

interface PreliminaryWorkResult {
	/** The final column record schema as result of successfully completing all migrations */
	evolvedColumns: TableColumnRecord;

	/** The finalized secondary keys from adding / dropping indexes */
	evolvedSecondaryKeyMap: SecondaryKeyBuilderResultMap;

	/** Resolved migration hashes */
	hashes: ReadonlyArray<MigrationHash>;

	/** The indexes to drop first, and those to add later */
	indexDiff: SecondaryKeyDiff;

	/** An array of pairs of operations and the associated column record schema to work on */
	opSnapshots: ReadonlyArray<OperationSnapshot>;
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

/** Whether indexes on an altered column can be kept: same `~type`, not computed, and neither Json/Custom. */
export const shouldPreserveIndexForAlteredColumnInMigration = (
	{ "~type": oldColumnType }: Column,
	{
		"~type": newColumnType,
		"~cfg": { computation: newColumnComputation },
	}: Column,
): boolean => {
	if (newColumnComputation) return false;

	if (oldColumnType !== newColumnType) return false;

	if (
		[oldColumnType, newColumnType].some(
			(columnType) =>
				columnType === ColumnTypeEnum.Json ||
				columnType === ColumnTypeEnum.Custom,
		)
	)
		return false;

	return true;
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
	pk: ReadonlyDeep<PrimaryKeyBuilderResult>;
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
					if (shouldRecreate)
						desiredSecondaryKeys.set(indexName, { dirty: true, idx: index });
					else desiredSecondaryKeys.delete(indexName);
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
	const toCreate = new Map<IdxName, ReadonlyDeep<SecondaryKeyBuilderResult>>();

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

/** PURE: migrates column record and indexes (no adapter calls). */
const performPreliminaryPendingMigrationWork = ({
	migrations,
	primaryKey,
	secondaryKeyMap,
	table,
	verifyHash,
}: {
	migrations: ReadonlyArray<Migration>;
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
	table: Table;
	verifyHash: boolean;
}): PreliminaryWorkResult => {
	const opSnapshots: OperationSnapshot[] = [];
	const migrationHashes: MigrationHash[] = [];
	let evolvingColumnRecord: TableColumnRecord = { ...table.c };
	let evolvingDesiredSecondaryKeys: DesiredSecondaryKeyMap =
		createDesiredSecondaryKeysFromIndexes(secondaryKeyMap);

	for (const migration of migrations) {
		const migrationHash: MigrationOperationHash[] = [];

		for (const op of migration) {
			const columns = evolvingColumnRecord;

			if (verifyHash) migrationHash.push(hashMigrationOperation(op, columns));

			evolvingDesiredSecondaryKeys = evolveDesiredIndexesForOperation({
				columns,
				desired: evolvingDesiredSecondaryKeys,
				op,
				pk: primaryKey,
			});

			switch (op.type) {
				case "addIndex":
				case "dropIndex":
					break;

				case "dropColumn":
				case "alterColumn":
				case "addColumn":
				case "renameColumn":
					opSnapshots.push({ columns, op });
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
		evolvedColumns: evolvingColumnRecord,
		evolvedSecondaryKeyMap: extractIndexesFromDesiredSecondaryKeys(
			evolvingDesiredSecondaryKeys,
		),
		hashes: migrationHashes,
		indexDiff: reconcileIndexDiff(
			secondaryKeyMap,
			evolvingDesiredSecondaryKeys,
		),
		opSnapshots,
	};
};

/** Any function that executes an operation on a row, with the column record schema, to produce a migrated row */
type RowOperationExecutor<Operation extends MigrationOperation> = (ctx: {
	op: Operation;
	/** To minimize garbage, this can be mutated directly */
	row: StorageTableRow;
	columns: TableColumnRecord;
	table: string;
}) => StorageTableRow;

const executeAddColumnOperation: RowOperationExecutor<
	MigrationAddColumnOperation
> = ({
	columns,
	op: {
		op: { backfiller, column },
	},
	row,
	table,
}): StorageTableRow => {
	const { name: columnName } = column;

	if (columnName in row) {
		throw createMigrationError(
			`Column '${columnName}' already exists in row for table '${table}'. This implies a migration mismatch. Column addition aborted`,
		);
	}

	const backfillValue =
		backfiller.type === "cb"
			? backfiller.cb(resolveTableRow(row, columns))
			: backfiller.val;

	const preparedInsertValue = column["~onInsert"](backfillValue);

	if (isNotUndefined(preparedInsertValue)) {
		row[columnName] = preparedInsertValue;
	}

	return row;
};

const executeDropColumnOperation: RowOperationExecutor<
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

const executeAlterColumnOperation: RowOperationExecutor<
	MigrationAlterColumnOperation
> = ({
	columns,
	op: {
		op: { column: newColumn, transform },
	},
	row,
	table,
}) => {
	const {
		name: columnName,
		"~cfg": { computation: newColumnComputation },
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

	const columnValue = resolveColumnInTableRow(oldColumn, row);

	const transformedValue = transform ? transform(columnValue) : columnValue;

	const preparedInsertValue = newColumn["~onInsert"](transformedValue);

	if (isNotUndefined(preparedInsertValue))
		rest[columnName] = preparedInsertValue;

	return rest;
};

const executeRenameColumnOperation: RowOperationExecutor<
	MigrationRenameColumnOperation
> = ({
	op: {
		op: { newName, oldName },
	},
	row,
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
		const tableName = table.name;

		for (const { columns, op } of opSnapshots) {
			switch (op.type) {
				case "addColumn":
					migratedRow = executeAddColumnOperation({
						columns,
						op,
						row: migratedRow,
						table: tableName,
					});
					break;
				case "dropColumn":
					migratedRow = executeDropColumnOperation({
						columns,
						op,
						row: migratedRow,
						table: tableName,
					});
					break;
				case "alterColumn":
					migratedRow = executeAlterColumnOperation({
						columns,
						op,
						row: migratedRow,
						table: tableName,
					});
					break;
				case "renameColumn":
					migratedRow = executeRenameColumnOperation({
						columns,
						op,
						row: migratedRow,
						table: tableName,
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
	columnRecord,
	migrations,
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
	columns: TableColumnRecord;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
	version: number;
}

export const executeMigrations = async ({
	adapter,
	migrations: allMigrations,
	primaryKey,
	secondaryKeyMap,
	table,
	trx,
	verifyHash,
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
			columnRecord: originalColumnRecord,
			hashes: persistedMigrationHashes,
			// Get all "previous" migrations
			migrations: allMigrations.slice(0, migrationListIndexToContinueFrom),
		});
	}

	const versionToMigrateTo = MIN_TABLE_VERSION + allMigrations.length;

	const didVerifySettingChange =
		persistedMigrationVerificationSetting !== verifyHash;

	// No work to do
	if (versionToMigrateTo === persistedVersion && !didVerifySettingChange)
		return {
			columns: originalColumnRecord,
			secondaryKeyMap,
			version: persistedVersion,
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
		indexDiff: { toCreate, toDrop },
		evolvedColumns,
		evolvedSecondaryKeyMap,
		hashes: newlyComputedMigrationHashes,
		opSnapshots,
	} = performPreliminaryPendingMigrationWork({
		migrations: pendingMigrations,
		primaryKey,
		// Assumption: secondaryKeyMap matches the adapter's actual indexes at run start.
		secondaryKeyMap,
		table,
		verifyHash,
	});

	// Drop affected indexes, migrate rows, then recreate indexes.
	await Promise.all(
		[...toDrop].map((name) =>
			adapter.schema.deleteIndex({ name, table: tableName, trx }),
		),
	);

	await runMigrationOperationsOnTable(trx.table(tableName), opSnapshots);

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
			columnRecord: originalColumnRecord,
			migrations: allMigrations,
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
		columns: evolvedColumns,
		secondaryKeyMap: evolvedSecondaryKeyMap,
		version: versionToMigrateTo,
	};
};
