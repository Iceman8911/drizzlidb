import type { StorageAdapter } from "../../adapter/base";
import { ArrayColumn } from "../../column/array";
import type { BaseColumn } from "../../column/base";
import {
	ColumnMetatableName,
	TableMetatableName,
} from "../../shared/constants";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../../shared/error";
import type { IdbTypeCompatible } from "../../shared/types/idb";
import type { GenericObject } from "../../shared/types/util";
import {
	executeCallbackWithResolvedDeps,
	isNotUndefined,
} from "../../shared/util";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxObject,
} from "../composite-index-callback";
import { getInternalTableMetatable } from "../metadata";
import type {
	ReadonlyTableColumnRecord,
	TableColumnRecord,
} from "../shared/column";
import type { Table } from "../table";
import type {
	TableMigrationAddColumnOperation,
	TableMigrationAnyColumnOperation,
	TableMigrationAnyColumnOperations,
	TableMigrationDropColumnOperation,
} from "./builder";

// The keypath always starts with the column name, since that's it's key / column in the table object. It may then optionally have sub-paths for object-like values with properties like blobs or arbitrary JSON objects.

// TODO: Will need a lot a bunch of changes to account for foreign keys

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: TableMigrationAnyColumnOperations[];
	/** Minimal table metadata */
	table: Table;
}

const { InternalError, MigrationError } = DrizzlidbErrorCodeEnum;

interface DropIndexMigrationContext {
	adapter: StorageAdapter;
	/** Columns to remove */
	cols: ReadonlyArray<BaseColumn>;
	tableName: string;
}

// TODO: Keep track of a metadata table / map for column names -> set of indexes that use the columns
/** Removes all single and composite indexes for the given columna dn returns a new columnr ecord excluding the removes columns */
const dropRegularIndexes = async ({
	cols: columnsToDrop,
	tableName,
	adapter,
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

		const { isPrimaryKey } = col["~cfg"];

		if (isPrimaryKey) {
			throw new DrizzlidbError({
				code: MigrationError,
				details: { name: tableName },
				message: `Cannot drop primary key column ${col.name} in a migration. You might want to \`.recreate()\` the table instead.`,
			});
		}
	}

	// Also drop composite indexes including this column too
	const adapterTable = await adapter.schema.getTable(tableName);

	for (const idxName of await adapter.schema.listIndexes(tableName)) {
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
		await adapter.schema.deleteIndex(tableName, idxName);
	}
};

interface AddIndexMigrationContext {
	adapter: StorageAdapter;
	/** Column to add */
	col: BaseColumn;
	tableName: string;
}

const addRegularIndex = async ({
	adapter,
	col: columnToAdd,
	tableName,
}: AddIndexMigrationContext): Promise<void> => {
	const { indexName, idxPaths, isPrimaryKey } = columnToAdd["~cfg"];

	if (isPrimaryKey) {
		throw new DrizzlidbError({
			code: MigrationError,
			details: { name: tableName },
			message: `Cannot add primary key column ${columnToAdd.name} in a migration. Primary keys must be defined at table initialization. You might want to \`.recreate()\` the table instead.`,
		});
	}

	const isMultiEntry =
		columnToAdd instanceof ArrayColumn && columnToAdd["~cfg"].isMultiEntryIndex;
	const isUnique =
		columnToAdd["~cfg"].isUniqueIndex && adapter.capabilities.uniqueIndexes;

	if (indexName) {
		if (idxPaths) {
			for (const path of idxPaths) {
				await adapter.schema.createIndex(
					tableName,
					indexName,
					`${columnToAdd.name}.${path}`,
					{ multiEntry: isMultiEntry, unique: isUnique },
				);
			}
		} else {
			await adapter.schema.createIndex(tableName, indexName, columnToAdd.name, {
				multiEntry: isMultiEntry,
				unique: isUnique,
			});
		}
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
}

const addCompositeIndexes = async ({
	adapter,
	idxs: compositeIdxsToAdd,
	tableName,
}: AddCompositeColumnIndexesContext): Promise<void> => {
	const {
		compoundIndexes: supportsCompoundIndexes,
		uniqueIndexes: supportsUniqueIndex,
	} = adapter.capabilities;

	if (!supportsCompoundIndexes) return;

	for (const { name: idxName, columns, type: idxType } of compositeIdxsToAdd) {
		switch (idxType) {
			case "multi":
			case "unique":
			case "index": {
				const isUnique = idxType === "unique" && supportsUniqueIndex;
				const isMultiEntry = idxType === "multi";

				await adapter.schema.createIndex(
					tableName,
					idxName,
					convertResolvedCompositeIdxColumnArgsToKeyPaths(columns),
					{ multiEntry: isMultiEntry, unique: isUnique },
				);

				break;
			}
			case "primary": {
				throw new DrizzlidbError({
					code: MigrationError,
					details: { name: tableName },
					message: `Cannot add primary composite key ${idxName} in a migration. Primary composite keys must be defined at table initialization. You might want to \`.recreate()\` the table instead.`,
				});
			}

			default: {
				const _exhaustive: never = idxType;

				throw new DrizzlidbError({
					code: InternalError,
					message: `Unexpected index type: ${_exhaustive}`,
				});
			}
		}
	}
};

interface IndexMigrationContext {
	adapter: StorageAdapter;
	cols: ReadonlyTableColumnRecord;
	op: TableMigrationAnyColumnOperation;
	table: Table;
}

const migrateIndex = async ({
	adapter,
	cols,
	op: { op, type },
	table,
}: IndexMigrationContext): Promise<void> => {
	const compositeIdxMethods = makeTableCompositeIdxMethods(table.name);

	switch (type) {
		case "add": {
			const { builder: columnBuilder, name } = op(cols);

			const { indexName } = columnBuilder["~cfg"];

			// If no index, then there's no point in doing wasted work
			if (!indexName) break;

			const newCol = columnBuilder["~build"](table, name);

			await addRegularIndex({
				adapter,
				col: newCol,
				tableName: table.name,
			});
			break;
		}
		case "drop": {
			const colsToDrop = op(cols);

			await dropRegularIndexes({
				adapter,
				cols: colsToDrop,
				tableName: table.name,
			});
			break;
		}
		case "index": {
			const compositeIdxs = op(cols, compositeIdxMethods);

			await addCompositeIndexes({
				adapter,
				idxs: compositeIdxs,
				tableName: table.name,
			});

			break;
		}
		default: {
			const _exhaustive: never = type;

			throw new DrizzlidbError({
				code: InternalError,
				message: `Unknown migration step: ${_exhaustive}`,
			});
		}
	}
};

const resolveColumnRecordAfterOperation = ({
	cols,
	op: { op, type },
	table,
}: {
	cols: ReadonlyTableColumnRecord;
	op: TableMigrationAnyColumnOperation;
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

		default: {
			const _exhaustive: never = type;

			throw new DrizzlidbError({
				code: InternalError,
				message: `Unexpexted operation type: ${_exhaustive}`,
			});
		}
	}
};

interface PreliminaryWorkContext extends MigrationContext {}

interface OperationPair {
	/** Columns that may be modified from the previous operation, and to be passed into the associated operation */
	cols: TableColumnRecord;

	op: TableMigrationAnyColumnOperation;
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
}: PreliminaryWorkContext): Promise<PreliminaryWorkResult> => {
	let modifiedColumnRecord: ReadonlyTableColumnRecord = table.cols;

	const operationPairs: OperationPair[] = [];

	for (const migration of migrations) {
		for (const operation of migration) {
			operationPairs.push({ cols: modifiedColumnRecord, op: operation });

			await migrateIndex({
				adapter,
				cols: modifiedColumnRecord,
				op: operation,
				table,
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
	op: TableMigrationAddColumnOperation;
}

const addColumnData = async ({
	cols,
	op,
	row,
	table,
}: AddColumnDataMigrationContext): Promise<GenericObject> => {
	const { builder: columnBuilder, name: columnName, from } = op(cols);

	const { computation, defaultVal, isNullable } = columnBuilder["~cfg"];

	let resolvedInsertionValue: IdbTypeCompatible | undefined;

	/** If no intializer, check if a default value cb exists, the column is nullable, or the insert value is auto-generated. If not, throw */
	if (!from) {
		if (!computation && !isNotUndefined(defaultVal) && !isNullable) {
			throw new DrizzlidbError({
				code: MigrationError,
				details: {
					name: table.name,
				},
				message: `Column '${columnName}' requires an insertion value and cannot be added to the table without it.`,
			});
		}

		if (computation) {
			// Computed columns don't store values, at least for now, since they're computed on demand, so do nothing here.
			return row;
		} else if (isNotUndefined(defaultVal)) {
			/** `defaultVal` may be a value or promisable callback */
			const resolvedDefault =
				defaultVal instanceof Function
					? await Promise.resolve(defaultVal())
					: defaultVal;

			resolvedInsertionValue = resolvedDefault;
		} else if (isNullable) {
			resolvedInsertionValue = null;
		}
	} else {
		const { deps, map } = from;

		// Map the required dependencies to the row's values and get the insertion value.
		resolvedInsertionValue = await executeCallbackWithResolvedDeps(
			{
				cb: map,
				deps,
				row,
			},
			(depColumnName) => {
				if (!(depColumnName in row)) {
					throw new DrizzlidbError({
						code: InternalError,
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
	op: TableMigrationDropColumnOperation;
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
	op: TableMigrationAnyColumnOperation;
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

		default: {
			const _exhaustive: never = type;

			throw new DrizzlidbError({
				code: InternalError,
				message: `Unexpected operation type: ${_exhaustive}`,
			});
		}
	}
};

const getTableVersion = async (
	adapter: StorageAdapter,
	tableName: string,
): Promise<number> => {
	const tableMetatable = await getInternalTableMetatable(adapter);

	const storedVal = await tableMetatable.get(tableName);

	return storedVal?.version ?? 1;
};

const setTableVersion = async (
	adapter: StorageAdapter,
	tableName: string,
	value: number,
): Promise<void> => {
	const tableMetatable = await getInternalTableMetatable(adapter);

	const storedVal = (await tableMetatable.get(tableName)) ?? {
		name: tableName,
		version: 1,
	};

	await tableMetatable.put({ ...storedVal, version: value }, tableName);
};

/** Runs the given migrations for a table and applies it to the underlying schema within the adapter. If it throws, the adapter should be left in a consistent state as if no migration had been attempted.
 *
 * Migrations are performed in their entirety per row i.e all pending migrations will ran on row 1, before any migration is ran on row 2.
 *
 * NOTE: This should only be called during database upgrade.
 *
 * @returns a record of the migrated columns.
 */
export const executeTableMigrations = async ({
	adapter,
	migrations: allMigrations,
	table,
}: MigrationContext): Promise<{
	cols: TableColumnRecord;
	/** Version number after migrations */
	version: number;
}> => {
	const tableName = table.name;

	/** If there's only one migration, we should end up on version 2 */
	const versionToMigrateTo = allMigrations.length + 1;

	const finalizedColumnRecord = await adapter.trx(
		[tableName, TableMetatableName, ColumnMetatableName],
		"readwrite",
		async () => {
			const adapterTable = await adapter.schema.getTable(table.name);

			if (!adapterTable) {
				// This should've been made beforehand in the table's init method, unless I forgot something :p
				throw new DrizzlidbError({
					code: InternalError,
					message: `Table ${table.name} does not exist in the adapter schema during migration execution`,
				});
			}

			const currentVersion = await getTableVersion(adapter, table.name);

			/** With 2 migrations, the version number to end up on is 3. If all migrations need to be carried out, the version number will be 1 (1 minus 1 is 0 so all migrations are ran) */
			const migrationsToRun = allMigrations.slice(currentVersion - 1);

			const { finalCols: finalizedColumnRecord, operationPairs } =
				await performPreliminaryWork({
					adapter,
					migrations: migrationsToRun,
					table,
				});

			for await (const { key: rowKey, value: row } of adapterTable.scan()) {
				if (!isNotUndefined(row))
					throw new DrizzlidbError({
						code: InternalError,
						message: `Missing row value in table '${table.name}'`,
					});

				let tempRow = row;

				for (const { cols, op } of operationPairs) {
					tempRow = await migrateColumnData({
						cols,
						op,
						row: tempRow,
						table,
					});
				}

				await adapterTable.put(tempRow, rowKey);
			}

			return finalizedColumnRecord;
		},
	);

	await setTableVersion(adapter, tableName, versionToMigrateTo);

	return { cols: finalizedColumnRecord, version: versionToMigrateTo };
};
