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
import {
	createInternalError,
	createInvalidSchemaError,
	createMigrationError,
} from "@/shared/error";
import { isNotUndefined } from "@/shared/util";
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
import { InternalTableEnum } from "../internal/enum";
import { getInternalTable } from "../internal/schema";
import { resolveColumnInTableRow, resolveTableRow } from "../shared/row";
import type {
	Migration,
	MigrationAddColumnOperation,
	MigrationAddIndexOperation,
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

interface PreliminaryWorkContext extends MigrationContext {}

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

	/** An array of pairs of operations and the associated column record schema to work on */
	opSnapshots: ReadonlyArray<OperationSnapshot>;
}

interface IndexMigrationContext {
	adapter: StorageAdapter;
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
	table: string;
	trx: StorageTransaction;
}

/** True if any of `columnLikes` resolves to one of `columnNames`. */
const columnLikesIncludeAny = (
	columnLikes: ReadonlyArray<ColumnLike>,
	columnNames: ReadonlySet<string>,
): boolean =>
	columnLikes.some((columnLike) =>
		columnNames.has(getColumnFromColumnLike(columnLike).name),
	);

/** Adds all indexes from the op's builder callback, refusing PK constraints. */
const addIndexesDuringMigration = async (
	{
		adapter,
		secondaryKeyMap: _secondaryKeyMap,
		table,
		trx,
	}: IndexMigrationContext,
	columns: TableColumnRecord,
	op: MigrationAddIndexOperation["op"],
): Promise<SecondaryKeyBuilderResultMap> => {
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

/** Deletes the named indexes from the adapter and the in-memory map. */
const dropIndexesDuringMigration = async (
	{
		adapter,
		secondaryKeyMap: _secondaryKeyMap,
		table,
		trx,
	}: IndexMigrationContext,
	names: Iterable<IdxName>,
): Promise<SecondaryKeyBuilderResultMap> => {
	const sks = new Map(_secondaryKeyMap);

	await Promise.all(
		[...names].map(async (idxName) => {
			sks.delete(idxName);

			await adapter.schema.deleteIndex({ name: idxName, table, trx });
		}),
	);

	return sks;
};

/** Drops every secondary index that touches any of `droppedColumnNames`,
 * throwing if any of those names is part of the primary key. */
const dropIndexesForDroppedColumns = async (
	ctx: IndexMigrationContext,
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>,
	droppedColumnNames: ReadonlySet<string>,
): Promise<SecondaryKeyBuilderResultMap> => {
	const { columnLikes: primaryKeyColumnLikes } = primaryKey;

	if (columnLikesIncludeAny(primaryKeyColumnLikes, droppedColumnNames))
		throw createMigrationError(
			`Primary key with columns '${primaryKeyColumnLikes
				.map((columnLike) => getColumnFromColumnLike(columnLike))
				.join(", ")}' cannot be dropped`,
		);

	const indexNamesToDrop = new Set<IdxName>();

	for (const { columnLikes, name: idxName } of ctx.secondaryKeyMap.values()) {
		if (columnLikesIncludeAny(columnLikes, droppedColumnNames))
			indexNamesToDrop.add(idxName);
	}

	return dropIndexesDuringMigration(ctx, indexNamesToDrop);
};

const getSecondaryKeysForColumn = (
	columnName: string,
	primaryKey: PrimaryKeyBuilderResult,
	secondaryKeyMap: SecondaryKeyBuilderResultMap,
): {
	/** Secondary keys that rely on the given column */
	keys: SecondaryKeyBuilderResultMap;

	/** Every other secondary key that doesn't rely on the given column */
	others: SecondaryKeyBuilderResultMap;
} => {
	const { columnLikes: primaryKeyColumnLikes } = primaryKey;
	const columnNameSet = new Set([columnName]);

	if (columnLikesIncludeAny(primaryKeyColumnLikes, columnNameSet))
		throw createMigrationError(
			`Primary key with columns '${primaryKeyColumnLikes
				.map((columnLike) => getColumnFromColumnLike(columnLike).name)
				.join(", ")}' cannot be altered. See '.recreate()'`,
		);

	const unrelatedSecondaryKeys = new Map<
		IdxName,
		ReadonlyDeep<SecondaryKeyBuilderResult>
	>();
	const relatedSecondaryKeys = new Map<
		IdxName,
		ReadonlyDeep<SecondaryKeyBuilderResult>
	>();

	for (const secondaryKey of secondaryKeyMap.values()) {
		if (columnLikesIncludeAny(secondaryKey.columnLikes, columnNameSet))
			relatedSecondaryKeys.set(secondaryKey.name, secondaryKey);
		else unrelatedSecondaryKeys.set(secondaryKey.name, secondaryKey);
	}

	return { keys: relatedSecondaryKeys, others: unrelatedSecondaryKeys };
};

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

const rebuildIndexesForRenamedColumns = async (
	ctx: IndexMigrationContext,
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>,
	{ newName, oldName }: MigrationRenameColumnOperation["op"],
): Promise<SecondaryKeyBuilderResultMap> => {
	const { keys: secondaryKeysToDelete, others: unrelatedSecondaryKeys } =
		getSecondaryKeysForColumn(oldName, primaryKey, ctx.secondaryKeyMap);

	const secondaryKeysToRebuild = new Map<
		IdxName,
		ReadonlyDeep<SecondaryKeyBuilderResult>
	>();

	// Drop the indexes
	await dropIndexesDuringMigration(ctx, secondaryKeysToDelete.keys());

	// Modify the key metadata and re-add them
	// For every relevant secondary key, rename any column-like that has the same name
	for (const [idxName, secondaryKey] of secondaryKeysToDelete) {
		const {
			columnLikes: [firstColumnLike, ...otherColumnLikes],
		} = secondaryKey;

		const transformedFirstColumnLike = renameColumnLikeIfMatchingOldName(
			firstColumnLike,
			oldName,
			newName,
		);

		const transformedOtherColumnLikes = otherColumnLikes.map((columnLike) =>
			renameColumnLikeIfMatchingOldName(columnLike, oldName, newName),
		);

		secondaryKeysToRebuild.set(idxName, {
			...secondaryKey,
			columnLikes: [transformedFirstColumnLike, ...transformedOtherColumnLikes],
		});
	}

	await ensureIndexesAndConstraintsExist({
		...ctx,
		secondaryKeys: secondaryKeysToRebuild.values(),
	});

	// Combine the unrelated keys and the ones we just renamed and rebuilt
	// TODO: use iterator methods to chain them
	return new Map([...unrelatedSecondaryKeys, ...secondaryKeysToRebuild]);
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

const dropOrPreserveIndexesForAlteredColumns = async (
	{ secondaryKeyMap, ...rest }: IndexMigrationContext,
	existingColumns: TableColumnRecord,
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>,
	{ column: newColumn }: MigrationAlterColumnOperation["op"],
): Promise<SecondaryKeyBuilderResultMap> => {
	const { name: columnName } = newColumn;

	const oldColumn = existingColumns[columnName];

	if (!oldColumn)
		throw createMigrationError(
			`Column '${columnName}' doesn't exist in evolving schema. Only columns '${Object.keys(existingColumns).join(", ")}' exist. Column alteration aborted`,
		);

	if (shouldPreserveIndexForAlteredColumnInMigration(oldColumn, newColumn))
		return secondaryKeyMap;

	// Drop the indexes since columns cannot be indexed
	const { keys: secondaryKeysToDelete, others: unrelatedSecondaryKeys } =
		getSecondaryKeysForColumn(columnName, primaryKey, secondaryKeyMap);

	await dropIndexesDuringMigration(
		{ secondaryKeyMap, ...rest },
		secondaryKeysToDelete.keys(),
	);

	return unrelatedSecondaryKeys;
};

/** Applies an op's index-side effects and returns the evolved secondary-key map. */
const migrateIndexesForOperation = async (
	ctx: IndexMigrationContext,
	columns: TableColumnRecord,
	op: MigrationOperation,
	primaryKey: ReadonlyDeep<PrimaryKeyBuilderResult>,
): Promise<SecondaryKeyBuilderResultMap> => {
	switch (op.type) {
		case "addIndex":
			return addIndexesDuringMigration(ctx, columns, op.op);
		case "dropIndex":
			return dropIndexesDuringMigration(ctx, op.op);
		case "dropColumn":
			return dropIndexesForDroppedColumns(ctx, primaryKey, op.op);
		case "renameColumn":
			return rebuildIndexesForRenamedColumns(ctx, primaryKey, op.op);
		case "alterColumn":
			return dropOrPreserveIndexesForAlteredColumns(
				ctx,
				columns,
				primaryKey,
				op.op,
			);
		case "addColumn":
			return ctx.secondaryKeyMap;
		default:
			throw DrizzlidbError.fromNever(op);
	}
};

/** Do migration work that is independent of rows such as migrating indexes, and return a list of other operations that must be run per row. */
const performPreliminaryPendingMigrationWork = async ({
	adapter,
	migrations,
	primaryKey,
	secondaryKeyMap,
	table,
	trx,
	verifyHash,
}: PreliminaryWorkContext): Promise<PreliminaryWorkResult> => {
	const opSnapshots: OperationSnapshot[] = [];
	const migrationHashes: MigrationHash[] = [];
	let evolvingColumnRecord: TableColumnRecord = { ...table.c };
	let evolvingSecondaryKeys: SecondaryKeyBuilderResultMap = secondaryKeyMap;

	for (let i = 0; i < migrations.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
		const migration = migrations[i]!;

		const migrationHash: MigrationOperationHash[] = [];

		for (let j = 0; j < migration.length; j++) {
			// biome-ignore lint/style/noNonNullAssertion: <boudned by loop>
			const op = migration[j]!;

			const columns = evolvingColumnRecord;

			if (verifyHash) migrationHash.push(hashMigrationOperation(op, columns));

			evolvingSecondaryKeys = await migrateIndexesForOperation(
				{
					adapter,
					secondaryKeyMap: evolvingSecondaryKeys,
					table: table.name,
					trx,
				},
				columns,
				op,
				primaryKey,
			);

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

		migrationHashes.push(migrationHash);
	}

	return {
		evolvedColumns: evolvingColumnRecord,
		evolvedSecondaryKeyMap: evolvingSecondaryKeys,
		hashes: migrationHashes,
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
		evolvedColumns,
		evolvedSecondaryKeyMap,
		hashes: newlyComputedMigrationHashes,
		opSnapshots,
	} = await performPreliminaryPendingMigrationWork({
		adapter,
		migrations: pendingMigrations,
		primaryKey,
		secondaryKeyMap,
		table,
		trx,
		verifyHash,
	});

	await runMigrationOperationsOnTable(trx.table(tableName), opSnapshots);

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
