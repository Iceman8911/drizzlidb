import type { StorageAdapter } from "../../adapter/base";
import { ArrayColumn } from "../../column/array";
import type { BaseColumn } from "../../column/base";
import { ColumnBuilderHelper } from "../../column/shared/column-builder-helpers";
import { ColumnHelper } from "../../column/shared/column-helpers";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../../shared/error";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxObject,
} from "../composite-index-callback";
import type { TableColumnRecord } from "../shared/column";
import type { Table } from "../table";
import type {
	TableMigrationDropColumnOperation,
	TableMigrationStagedColumnOperations,
} from "./builder";

// The keypath always starts with the column name, since that's it's key / column in the table object. It may then optionally have sub-paths for object-like values with properties like blobs or arbitrary JSON objects.

interface MigrationContext {
	adapter: StorageAdapter;
	compositeIdxs: ReadonlyArray<TableCompositeIdxObject>;
	migrations: TableMigrationStagedColumnOperations[];
	/** Minimal table metadata */
	table: Table;
}

interface DropMigrationResult {
	/** The record with the dropped columns removed */
	trimmedRecord: TableColumnRecord;
}

const { InternalError, MigrationError } = DrizzlidbErrorCodeEnum;

const getTableVersion = async (
	adapter: StorageAdapter,
	tableName: string,
): Promise<number> => {
	// TODO:

	return 1;
};

interface AddOrDropIndexMigrationContext {
	adapter: StorageAdapter;
	cols: ReadonlyArray<BaseColumn>;
	tableName: string;
}

const dropColumnIndexes = async ({
	cols: columnsToDrop,
	tableName,
	adapter,
}: AddOrDropIndexMigrationContext): Promise<void> => {
	for (const col of columnsToDrop) {
		const { isPrimaryKey, indexName } = col[ColumnHelper.Config];

		if (isPrimaryKey) {
			throw new DrizzlidbError({
				code: MigrationError,
				details: { name: tableName },
				message: `Cannot drop primary key column ${col.name} in a migration. You might want to \`.recreate()\` the table instead.`,
			});
		}

		// If an index exists
		if (indexName) {
			await adapter.schema.deleteIndex(tableName, indexName);
		}
	}
};

const addColumnIndexes = async ({
	adapter,
	cols: columnsToAdd,
	tableName,
}: AddOrDropIndexMigrationContext): Promise<void> => {
	for (const col of columnsToAdd) {
		const { indexName, idxPaths, isPrimaryKey } = col[ColumnHelper.Config];

		if (isPrimaryKey) {
			throw new DrizzlidbError({
				code: MigrationError,
				details: { name: tableName },
				message: `Cannot add primary key column ${col.name} in a migration. Primary keys must be defined at table initialization. You might want to \`.recreate()\` the table instead.`,
			});
		}

		const isMultiEntry =
			col instanceof ArrayColumn && col[ColumnHelper.Config].isMultiEntryIndex;
		const isUnique =
			col[ColumnHelper.Config].isUniqueIndex &&
			adapter.capabilities.uniqueIndexes;

		if (indexName) {
			if (idxPaths) {
				for (const path of idxPaths) {
					await adapter.schema.createIndex(
						tableName,
						indexName,
						`${col.name}.${path}`,
						{ multiEntry: isMultiEntry, unique: isUnique },
					);
				}
			} else {
				await adapter.schema.createIndex(tableName, indexName, col.name, {
					multiEntry: isMultiEntry,
					unique: isUnique,
				});
			}
		}
	}
};

interface AddCompositeColumnIndexesContext {
	adapter: StorageAdapter;
	idxs: ReadonlyArray<TableCompositeIdxObject>;
	tableName: string;
}

const addCompositeColumnIndexes = async ({
	adapter,
	idxs: compositeIdxsToAdd,
	tableName,
}: AddCompositeColumnIndexesContext): Promise<void> => {};

interface PreMigrationStepContext {
	adapter: StorageAdapter;
	cols: TableColumnRecord;
	migration: TableMigrationStagedColumnOperations;
	table: Table;
}

const runIndexMigrations = async ({
	adapter,
	cols,
	migration,
	table,
}: PreMigrationStepContext) => {
	const compositeIdxMethods = makeTableCompositeIdxMethods(table.name);

	for (const step of migration) {
		switch (step.type) {
			case "add": {
				const { column: columnBuilder, name } = step.op(cols);

				const { indexName } = columnBuilder[ColumnBuilderHelper.Config];

				// If no index, then there's no point in doing wasted work
				if (!indexName) break;

				const newCol = columnBuilder[ColumnBuilderHelper.Build](table, name);

				await addColumnIndexes({
					adapter,
					cols: [newCol],
					tableName: table.name,
				});
				break;
			}
			case "drop": {
				const colsToDrop = step.op(cols);

				await dropColumnIndexes({
					adapter,
					cols: colsToDrop,
					tableName: table.name,
				});
				break;
			}
			case "index": {
				const compositeIdxs = step.op(cols, compositeIdxMethods);

				await addCompositeColumnIndexes({
					adapter,
					idxs: compositeIdxs,
					tableName: table.name,
				});

				break;
			}
			default:
				throw new DrizzlidbError({
					code: InternalError,
					//@ts-expect-error -- Exhaustiveness check
					message: `Unknown migration step type ${step.type}`,
				});
		}
	}
};

/** Runs the given migrations for a table and applies it to the underlying schema within the adapter. If it throws, the adapter should be left in a consistent state as if no migration had been attempted.
 *
 * Migrations are performed in their entirety per row i.e all pending migrations will ran on row 1, before any migration is ran on row 2.
 *
 * NOTE: This should only be called during database upgrade.
 *
 * @returns the migrated columns and composite indexes to replace the olde ones in the table
 */
export const executeTableMigrations = async ({
	adapter,
	compositeIdxs,
	migrations,
	table,
}: MigrationContext): Promise<{
	cols: TableColumnRecord;
	compositeIdxs: ReadonlyArray<TableCompositeIdxObject>;
}> => {
	const adapterTable = await adapter.schema.getTable(table.name);

	if (!adapterTable) {
		// This should've been made beforehand in the table's init method, unless I forgot something :p
		throw new DrizzlidbError({
			code: InternalError,
			message: `Table ${table.name} does not exist in the adapter schema during migration execution`,
		});
	}

	const clonedCols = { ...table.cols };
	const clonedCompositeIdxs = [...compositeIdxs];

	const currentVersion = await getTableVersion(adapter, table.name);

	// Migrate each row in the table (TODO: pull this out into it's own function later)
	for await (const row of adapterTable.scan()) {
		for (let i = currentVersion; i < table.version; i++) {
			// -1 since migrations are 0 indexed but versions are 1 indexed
			// biome-ignore lint/style/noNonNullAssertion: <Cannot be null since we check the version range in the for loop condition>
			const migration = migrations[i - 1]!;

			// Perform any quick pre-migration steps if necessary (e.g. dropping indexes before dropping columns)
			if (i === currentVersion) {
				await runIndexMigrations({
					adapter,
					cols: clonedCols,
					migration,
					table,
				});
			}

			for (const step of migration) {
				switch (step.type) {
				}
			}
		}
	}

	return {} as never;
};
