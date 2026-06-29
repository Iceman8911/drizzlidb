import type { StorageAdapter, StorageTransaction } from "@repo/adapter/base";
import type { AdapterCompatibleValue } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Column } from "../column/base";
import { CustomColumnBuilder } from "../column/custom";
import { JsonColumnBuilder } from "../column/json";
import { ColumnIndexTypeEnum } from "../column/shared/enum";
import type { GenericObject } from "../shared/types/util";
import {
	executeCallbackWithResolvedDeps,
	isNotUndefined,
} from "../shared/util";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxObject,
} from "../table/composite-index-callback";
import { TableMetatable } from "../table/metadata";
import type {
	ReadonlyTableColumnRecord,
	TableColumnRecord,
} from "../table/shared/column";
import type { Table } from "../table/table";
import type {
	MigrationAddColumnOperation,
	MigrationAnyColumnOperation,
	MigrationAnyColumnOperations,
	MigrationDropColumnOperation,
} from "./builder";

// The keypath always starts with the column name, since that's it's key / column in the table object. It may then optionally have sub-paths for object-like values with properties like blobs or arbitrary JSON objects.

// TODO: Will need a lot a bunch of changes to account for foreign keys

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: MigrationAnyColumnOperations[];
	/** Minimal table metadata */
	table: Table;
	trx: StorageTransaction;
}

interface DropIndexMigrationContext {
	adapter: StorageAdapter;
	/** Columns to remove */
	cols: ReadonlyArray<Column>;
	tableName: string;
	trx: StorageTransaction;
}

// TODO: Keep track of a metadata table / map for column names -> set of indexes that use the columns
/** Removes all single and composite indexes for the given columna dn returns a new columnr ecord excluding the removes columns */
const dropRegularIndexes = async ({
	cols: columnsToDrop,
	tableName,
	adapter,
	trx,
}: DropIndexMigrationContext): Promise<void> => {
	/** Any keypath that starts with a value in here will be dropped, including composites.
	 *
	 * This is mostly just used to find composite indexes easily.
	 *
	 * NOTE: These are also the names of columns to be dropped
	 */
	const keyPathPrefixesOfIdxsToDrop = new Set<string>();
	const idxNamesToDrop = new Set<string>();

	for (const col of columnsToDrop) {
		keyPathPrefixesOfIdxsToDrop.add(col.name);

		if (col["~hasIdxType"](ColumnIndexTypeEnum.Primary)) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.MigrationError,
				details: { operation: "drop", stage: "index", table: tableName },
				message: `Cannot drop primary key column ${col.name} in a migration. You might want to \`.recreate()\` the table instead.`,
			});
		}
	}

	// Also drop composite indexes including this column too
	const adapterTable = trx.table(tableName);

	for (const idxName of await adapter.schema.listIndexes({
		table: tableName,
		trx,
	})) {
		const keyPath = adapterTable?.index(idxName).keyPath;

		if (!keyPath) continue;

		const normalizedKeyPaths =
			typeof keyPath === "string" ? [keyPath] : keyPath;

		// Get the keypath prefix (aka the column name that was used to create index) and compare with the set earlier.
		for (const compositeIdxPart of normalizedKeyPaths) {
			const [prefix] = compositeIdxPart.split(".");

			if (prefix && keyPathPrefixesOfIdxsToDrop.has(prefix)) {
				idxNamesToDrop.add(idxName);
				break;
			}
		}
	}

	for (const idxName of idxNamesToDrop) {
		await adapter.schema.deleteIndex({ name: idxName, table: tableName, trx });
	}
};

interface AddIndexMigrationContext {
	adapter: StorageAdapter;
	/** Column to add */
	col: Column;
	tableName: string;

	trx: StorageTransaction;
}

const addRegularIndex = async ({
	adapter,
	col: columnToAdd,
	tableName,
	trx,
}: AddIndexMigrationContext): Promise<void> => {
	const { idxs } = columnToAdd["~cfg"];

	if (!idxs) return;

	for (const idx of idxs) {
		if (idx.type === ColumnIndexTypeEnum.Primary) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.MigrationError,
				details: { operation: "add", stage: "index", table: tableName },
				message: `Cannot add primary key column ${columnToAdd.name} in a migration. Primary keys must be defined at table initialization. You might want to \`.recreate()\` the table instead.`,
			});
		}
	}

	for (const idx of idxs) {
		await adapter.schema.createIndex({
			name: idx.name,
			options: {
				keyPath: idx.path
					? `${columnToAdd.name}.${idx.path}`
					: columnToAdd.name,
				kind: "single",
				multiEntry: idx.type === ColumnIndexTypeEnum.MultiEntry,
				type: columnToAdd["~cfg"].type,
				unique: idx.type === ColumnIndexTypeEnum.Unique,
			},
			table: tableName,
			trx,
		});
	}
};

const convertResolvedCompositeIdxColumnArgsToKeyPaths = (
	cols: TableCompositeIdxObject["columns"],
): ReadonlyArray<string> =>
	cols.map((col) =>
		col.type === "path" ? `${col.column.name}.${col.path}` : col.column.name,
	);

interface AddCompositeColumnIndexesContext {
	adapter: StorageAdapter;
	idxs: ReadonlyArray<TableCompositeIdxObject>;
	tableName: string;
	trx: StorageTransaction;
}

const addCompositeIndexes = async ({
	adapter,
	idxs: compositeIdxsToAdd,
	tableName,
	trx,
}: AddCompositeColumnIndexesContext): Promise<void> => {
	for (const { name: idxName, columns, type: idxType } of compositeIdxsToAdd) {
		switch (idxType) {
			case ColumnIndexTypeEnum.CompositeIndex:
			case ColumnIndexTypeEnum.CompositeUnique: {
				const isUnique = idxType === ColumnIndexTypeEnum.CompositeUnique;

				await adapter.schema.createIndex({
					name: idxName,
					options: {
						keyPath: convertResolvedCompositeIdxColumnArgsToKeyPaths(columns),
						kind: "composite",
						type: columns.map((colLike) => colLike.column["~cfg"].type),
						unique: isUnique,
					},
					table: tableName,
					trx,
				});

				break;
			}
			case ColumnIndexTypeEnum.CompositePrimary: {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.MigrationError,
					details: { operation: "add", stage: "index", table: tableName },
					message: `Cannot add primary composite key ${idxName} in a migration. Primary composite keys must be defined at table initialization. You might want to \`.recreate()\` the table instead.`,
				});
			}

			default:
				throw DrizzlidbError.fromNever(idxType);
		}
	}
};

interface IndexMigrationContext {
	adapter: StorageAdapter;
	cols: ReadonlyTableColumnRecord;
	op: MigrationAnyColumnOperation;
	table: Table;
	trx: StorageTransaction;
}

const migrateIndex = async ({
	adapter,
	cols,
	op: { op, type },
	table,
	trx,
}: IndexMigrationContext): Promise<void> => {
	const compositeIdxMethods = makeTableCompositeIdxMethods(table.name);

	switch (type) {
		case "add": {
			const { builder: columnBuilder, name } = op(cols);

			const { idxs } = columnBuilder["~cfg"];

			// If no index, then there's no point in doing wasted work
			if (!idxs) break;

			const newCol = columnBuilder["~build"](table, name);

			await addRegularIndex({
				adapter,
				col: newCol,
				tableName: table.name,
				trx,
			});
			break;
		}
		case "drop": {
			const colsToDrop = op(cols);

			await dropRegularIndexes({
				adapter,
				cols: colsToDrop,
				tableName: table.name,
				trx,
			});

			// Remove composite idxs from the table map that have a constituent column that was dropped
			for (const droppedColumn of colsToDrop) {
				const idxsThatHaveADroppedColumn =
					table["~compositeIdxMap"].get(droppedColumn.id) ?? [];

				for (const {
					columns: columnsToRemoveFromMap,
				} of idxsThatHaveADroppedColumn) {
					for (const col of columnsToRemoveFromMap) {
						table["~compositeIdxMap"].delete(col.column.id);
					}
				}
			}

			break;
		}
		case "index": {
			const compositeIdxs = op(cols, compositeIdxMethods);

			await addCompositeIndexes({
				adapter,
				idxs: compositeIdxs,
				tableName: table.name,
				trx,
			});

			// Add composite idxs to table map
			for (const idx of compositeIdxs) {
				for (const { column } of idx.columns) {
					const existing = table["~compositeIdxMap"].get(column.id) ?? [];

					table["~compositeIdxMap"].set(column.id, existing.concat(idx));
				}
			}

			break;
		}

		default:
			throw DrizzlidbError.fromNever(type);
	}
};

const resolveColumnRecordAfterOperation = ({
	cols,
	op: { op, type },
	table,
}: {
	cols: ReadonlyTableColumnRecord;
	op: MigrationAnyColumnOperation;
	table: Table;
}): TableColumnRecord => {
	switch (type) {
		case "add": {
			const { builder, name } = op(cols);

			const addedColumn = builder["~build"](table, name);

			return { ...cols, [name]: addedColumn };
		}
		case "drop": {
			const namesOfColumnsToDrop = new Set<string>();

			for (const columnToDrop of op(cols)) {
				namesOfColumnsToDrop.add(columnToDrop.name);
			}

			// Prefer reconstructing a new object to `delete`ing the property for JIT-friendliness
			const newColumnRecord: TableColumnRecord = {};

			for (const key in cols) {
				if (!namesOfColumnsToDrop.has(key))
					// biome-ignore lint/style/noNonNullAssertion: <This is bounded and so cannot be nullish>
					newColumnRecord[key] = cols[key]!;
			}

			return newColumnRecord;
		}

		case "index":
			return cols;

		default:
			throw DrizzlidbError.fromNever(type);
	}
};

interface PreliminaryWorkContext extends MigrationContext {}

interface OperationPair {
	/** Columns that may be modified from the previous operation, and to be passed into the associated operation */
	cols: TableColumnRecord;

	op: MigrationAnyColumnOperation;
}

interface PreliminaryWorkResult {
	/** The finalized column record after all migrations are successfully applied */
	finalCols: TableColumnRecord;

	/** To prevent wasted work, this stores the columns that should be passed into a given operation (since operations may add or remove columns) for every operation in all the migrations */
	operationPairs: ReadonlyArray<OperationPair>;
}

/** Do work that's independent of each row, like migrating indexes and computing the resolved column record. */
const performPreliminaryWork = async ({
	adapter,
	migrations,
	table,
	trx,
}: PreliminaryWorkContext): Promise<PreliminaryWorkResult> => {
	let modifiedColumnRecord: ReadonlyTableColumnRecord = table.columns;

	const operationPairs: OperationPair[] = [];

	for (const migration of migrations) {
		for (const operation of migration) {
			operationPairs.push({ cols: modifiedColumnRecord, op: operation });

			await migrateIndex({
				adapter,
				cols: modifiedColumnRecord,
				op: operation,
				table,
				trx,
			});

			modifiedColumnRecord = resolveColumnRecordAfterOperation({
				cols: modifiedColumnRecord,
				op: operation,
				table,
			});
		}
	}

	return { finalCols: modifiedColumnRecord, operationPairs };
};

interface SharedColumnDataMigrationContext {
	cols: ReadonlyTableColumnRecord;
	row: GenericObject;
	table: Table;
}

interface AddColumnDataMigrationContext
	extends SharedColumnDataMigrationContext {
	op: MigrationAddColumnOperation;
}

const addColumnData = async ({
	cols,
	op,
	row,
	table,
}: AddColumnDataMigrationContext): Promise<GenericObject> => {
	const { builder: columnBuilder, name: columnName, from } = op(cols);

	const { computation, defaultVal, isNullable } = columnBuilder["~cfg"];

	let resolvedInsertionValue: AdapterCompatibleValue | undefined;

	/** If no intializer, check if a default value cb exists, the column is nullable, or the insert value is auto-generated. If not, throw */
	if (!from) {
		if (!computation && !isNotUndefined(defaultVal) && !isNullable) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.MigrationError,
				details: {
					operation: "add",
					stage: "data",
					table: table.name,
				},
				message: `Column '${columnName}' requires an insertion value and cannot be added to the table without it.`,
			});
		}

		if (computation) {
			// Computed columns don't store values, at least for now, since they're computed on demand, so do nothing here.
			return row;
		} else if (isNotUndefined(defaultVal)) {
			const resolvedDefault =
				defaultVal.kind === "cb" ? defaultVal.cb() : defaultVal.val;

			if (columnBuilder instanceof JsonColumnBuilder)
				resolvedInsertionValue =
					columnBuilder["~cfg"].schema?.(resolvedDefault) ??
					// Json columns without schema transformers are assummed to store a compatible value as is. If not, the underlying adapter will throw anyway
					(resolvedDefault as AdapterCompatibleValue);
			else if (columnBuilder instanceof CustomColumnBuilder)
				resolvedInsertionValue =
					columnBuilder["~cfg"].codec?.to(resolvedDefault) ??
					// Custom columns without codec transformers are assummed to store a compatible value as is. If not, the underlying adapter will throw anyway
					(resolvedDefault as AdapterCompatibleValue);
			else
				resolvedInsertionValue =
					// No other column type has manual transforms so assume the user gave a valid value
					resolvedDefault as AdapterCompatibleValue;
		} else if (isNullable) {
			resolvedInsertionValue = null;
		}
	} else {
		const { deps, map } = from;

		// Map the required dependencies to the row's values and get the insertion value.
		resolvedInsertionValue = executeCallbackWithResolvedDeps(
			{
				cb: map,
				deps,
				row,
			},
			(depColumnName) => {
				if (!(depColumnName in row)) {
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.InternalError,
						message: `Dependent column '${depColumnName}' has no value in the row.`,
					});
				}
			},
		);
	}

	return { ...row, [columnName]: resolvedInsertionValue };
};

interface DropColumnDataMigrationContext
	extends SharedColumnDataMigrationContext {
	op: MigrationDropColumnOperation;
}

/** Removes the columns and their values from the row, and returns the new column record after removing it */
const dropColumnData = ({
	cols,
	op,
	row,
}: DropColumnDataMigrationContext): GenericObject => {
	const columnsToDrop = op(cols);

	const columnNamesToDrop = new Set<string>();

	for (const col of columnsToDrop) {
		columnNamesToDrop.add(col.name);
	}

	// Reconstructing a new object is often more JIT-friendly than using `delete`
	const newRowValue: GenericObject = {};

	for (const key in row) {
		if (!columnNamesToDrop.has(key)) {
			newRowValue[key] = row[key];
		}
	}

	return newRowValue;
};

interface AnyColumnDataMigrationContext
	extends SharedColumnDataMigrationContext {
	op: MigrationAnyColumnOperation;
}

/** Runs a data migration for a single row and returns the modified row value */
const migrateColumnData = async ({
	cols,
	op: { op, type },
	row,
	table,
}: AnyColumnDataMigrationContext): Promise<GenericObject> => {
	switch (type) {
		case "add": {
			return addColumnData({
				cols,
				op,
				row,
				table,
			});
		}
		case "drop": {
			return dropColumnData({
				cols,
				op,
				row,
				table,
			});
		}
		case "index":
			// Indexes aren't handled here
			return row;

		default:
			throw DrizzlidbError.fromNever(type);
	}
};

interface DataMigrationContext {
	ops: ReadonlyArray<OperationPair>;
	table: Table;
	trx: StorageTransaction;
}

const performDataMigrations = async ({
	ops,
	table,
	trx,
}: DataMigrationContext) => {
	const adapterTable = trx.table(table.name);

	for await (const { key: rowKey, value: row } of adapterTable.scan()) {
		let tempRow = row;

		for (const { cols, op } of ops) {
			tempRow = await migrateColumnData({
				cols,
				op,
				row: tempRow,
				table,
			});
		}

		await adapterTable.put(tempRow, rowKey);
	}
};

const getTableVersion = async (
	trx: StorageTransaction,
	tableName: string,
): Promise<number> => {
	const tableMetatable = TableMetatable["~table"](trx);

	const storedVal = await tableMetatable.get(tableName);

	return storedVal?.version ?? 1;
};

const setTableVersion = async (
	trx: StorageTransaction,
	tableName: string,
	value: number,
): Promise<void> => {
	const adapterTable = TableMetatable["~table"](trx);

	const storedVal = (await adapterTable.get(tableName)) ?? {
		name: tableName,
		version: 1,
	};

	await adapterTable.put({ ...storedVal, version: value }, tableName);
};

/** Runs the given migrations for a table and applies it to the underlying schema within the adapter. If it throws, the adapter should be left in a consistent state as if no migration had been attempted.
 *
 * Migrations are performed in their entirety per row i.e all pending migrations will ran on row 1, before any migration is ran on row 2.
 *
 * NOTE: This should only be called during database upgrade.
 *
 * @returns a record of the migrated columns.
 */
export const executeMigrations = async ({
	adapter,
	migrations: allMigrations,
	table,
	trx,
}: MigrationContext): Promise<TableColumnRecord> => {
	const tableName = table.name;

	/** If there's only one migration, we should end up on version 2 */
	const versionToMigrateTo = allMigrations.length + 1;

	const currentVersion = await getTableVersion(trx, table.name);

	/** With 2 migrations, the version number to end up on is 3. If all migrations need to be carried out, the version number will be 1 (1 minus 1 is 0 so all migrations are ran) */
	const migrationsToRun = allMigrations.slice(currentVersion - 1);

	const { finalCols: finalizedColumnRecord, operationPairs } =
		await performPreliminaryWork({
			adapter,
			migrations: migrationsToRun,
			table,
			trx,
		});

	await performDataMigrations({ ops: operationPairs, table, trx });

	await setTableVersion(trx, tableName, versionToMigrateTo);

	return finalizedColumnRecord;
};

// Use new transactions for the data migration
