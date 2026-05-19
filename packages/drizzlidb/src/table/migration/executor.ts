import type { StorageAdapter } from "../../adapter/base";
import type { TableColumnRecord } from "../shared/column";
import type { TableMigrationStagedColumnOperations } from "./builder";

interface MigrationContext {
	adapter: StorageAdapter;
	migrations: TableMigrationStagedColumnOperations[];
	/** Minimal table metadata */
	table: {
		name: string;
		cols: TableColumnRecord;
	};
}

/** Runs the given migrations for a table and applies it to the underlying schema within the adapter.
 *
 * NOTE: This should only be called during database upgrade.
 */
export const executeTableMigrations = async (
	ctx: MigrationContext,
): Promise<void> => {
	// TODO: setup db api so we can fetch the stored version number for the table. For now we'll default to 1 and assume all migrations need to be run.
	const currentVersion = 1;

	// 1 migration per version. So 1 migration pushes to v2, 2 migrations push to v3, etc.
	const versionToMigrateTo = ctx.migrations.length;

	for (let i = currentVersion; i < versionToMigrateTo; i++) {
		// -1 since migrations are 0 indexed but versions are 1 indexed
		// biome-ignore lint/style/noNonNullAssertion: <Cannot be null since we check the version range in the for loop condition>
		const migration = ctx.migrations[i - 1]!;
	}
};
