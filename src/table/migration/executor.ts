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

			return {
				...otherColumns,
				[newName]: column["~clone"](column.table, newName),
			};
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

/**
 * When altering columns, indexes should only be preserved if these conditions are all fulfilled:
 *
 * - The new column is NOT computed (`RegularIdxBuilder.on` refuses computed columns, so a `→ computed` alter would leave related indexes dangling)
 * - The new column is of the SAME `~type`, but may differ in other settings (nullability, defaults, etc). A type change can silently flip index semantics: `array -> scalar` degrades a `multiEntry` index, `scalar -> array` swaps whole-array vs per-element keys, and a `unique` index can break mid-iteration if the user's `transform` isn't injective
 * - Neither the old nor new column is of type Json or Custom. Other keyPath-bearing types (Array, Bytes, Blob) only expose structural literals (`"length"`, `"size"`, …) guaranteed by every instance of that type. Json/Custom keyPaths come from type-level schema/codec shapes that aren't available at runtime, so a stored `keyPath: "user.id"` can't be verified against the new shape even with `~type` unchanged
 *
 * ### Why not make it more intelligent? Since number() -> string() alterations are still indexable with no changes
 *
 * Well that requires:
 *
 * - Per-index inspection by kind (multiEntry only makes sense on arrays, unique can be broken by a non-injective user transform, regular is type-agnostic for scalars) and matching each against the new column's storage type
 * - Verifying every stored keyPath against the new shape, which is impossible for Json/Custom since keyPath shapes live only at the type level (so the smart path is blocked for exactly the columns most likely to need it)
 * - More mental load on users, since "did my specific alter keep my specific indexes?" becomes case-by-case
 *
 * So it's intentionally simple enough for the time being.
 */
const shouldPreserveIndexForAlteredColumn = (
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

	if (shouldPreserveIndexForAlteredColumn(oldColumn, newColumn))
		// Preserve indexes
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
	}

	return {
		evolvedColumns: evolvingColumnRecord,
		evolvedSecondaryKeyMap: evolvingSecondaryKeys,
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
	const { name: columnName } = newColumn;
	const oldColumn = columns[columnName];

	if (!oldColumn)
		throw createMigrationError(
			`Column '${columnName}' is missing in a row in table '${table}'. Column alteration aborted`,
		);

	const { [columnName]: _, ...rest } = row;

	const columnValue = resolveColumnInTableRow(oldColumn, row);

	const transformedValue = transform ? transform(columnValue) : columnValue;

	// Some column alterations may not have a transformation so defaulting to the original value works
	// TODO: know whether this column is indexed so we can pass `true` as the second param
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
	for await (const { primaryKey, value: row } of table.scan()) {
		// We can freely mutate this since it's cloned from the table anyway
		let migratedRow = row;
		const tableName = table.name;

		for (const { columns, op } of opSnapshots) {
			switch (op.type) {
				case "addColumn":
					migratedRow = executeAddColumnOperation({
						columns,
						op,
						row,
						table: tableName,
					});
					break;
				case "dropColumn":
					migratedRow = executeDropColumnOperation({
						columns,
						op,
						row,
						table: tableName,
					});
					break;
				case "alterColumn":
					migratedRow = executeAlterColumnOperation({
						columns,
						op,
						row,
						table: tableName,
					});
					break;
				case "renameColumn":
					migratedRow = executeRenameColumnOperation({
						columns,
						op,
						row,
						table: tableName,
					});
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
	secondaryKeyMap: SecondaryKeyBuilderResultMap;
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
			secondaryKeyMap,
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

	const { evolvedColumns, evolvedSecondaryKeyMap, opSnapshots } =
		await performPreliminaryWork({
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
		secondaryKeyMap: evolvedSecondaryKeyMap,
		version: versionToMigrateTo,
	};
};
