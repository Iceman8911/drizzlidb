import type { StorageAdapter } from "../../adapter/base";
import type { TableCompositeIdxObject } from "../composite-index-callback";
import type { TableColumnRecord } from "../shared/column";
import type { TableMigrationStagedColumnOperations } from "./builder";

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: TableMigrationStagedColumnOperations[];
	/** Minimal table metadata */
	table: {
		name: string;
		cols: TableColumnRecord;
		version: number;
		compositeIdxs: ReadonlyArray<TableCompositeIdxObject>;
	};
}

/** Runs the given migrations for a table and applies it to the underlying schema within the adapter. If it throws, the adapter should be left in a consistent state as if no migration had been attempted.
 *
 * NOTE: This should only be called during database upgrade.
 *
 * @returns the migrated columns and composite indexes to replace the olde ones in the table
 */
export const executeTableMigrations = async ({
	adapter,
	migrations,
	table,
}: MigrationContext): Promise<{
	cols: TableColumnRecord;
	compositeIdxs: ReadonlyArray<TableCompositeIdxObject>;
}> => {
	// TODO: setup db api so we can fetch the stored version number for the table. For now we'll default to 1 and assume all migrations need to be run.
	const currentVersion = 1;

	for (let i = currentVersion; i < table.version; i++) {
		// -1 since migrations are 0 indexed but versions are 1 indexed
		// biome-ignore lint/style/noNonNullAssertion: <Cannot be null since we check the version range in the for loop condition>
		const migration = migrations[i - 1]!;
	}

	return {} as never;
};
