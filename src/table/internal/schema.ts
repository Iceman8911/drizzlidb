import type {
	StorageTable,
	StorageTableRow,
	StorageTransaction,
} from "@/adapter/base";
import type { Satisfies } from "@/shared/types/util";
import type { MigrationHash } from "../migration/hash";
import type { InternalTableEnum } from "./enum";

type Schema<
	TShape extends StorageTableRow = StorageTableRow,
	TPk extends keyof TShape = keyof TShape,
> = {
	shape: TShape;
	pk: TPk;
};

type TableMetaSchemaV1 = Schema<
	{
		/** Table name. Primary key */
		name: string;

		/** Persisted version after migrations */
		version: number;

		/** When the table reached the given version */
		appliedAtMs: number;

		/** Hash of each migration ran to reach the given version */
		migrationHashes: ReadonlyArray<MigrationHash>;

		/** Library version. Incremented manually between breaking schema changes */
		libraryVersion: 1;

		/** Whether or not the migrations for the given table should be verified to catch inconsistencies */
		verifyMigration: boolean;
	},
	"name"
>;

type TableMetaSchemaEvolution = readonly [TableMetaSchemaV1];

type GetLatestSchema<TSchemaEvolution extends ReadonlyArray<Schema>> =
	TSchemaEvolution extends readonly [
		...infer _EarlierSchemas extends ReadonlyArray<Schema>,
		infer LatestSchema extends Schema,
	]
		? LatestSchema
		: never;

/** Mostly static internal table schemas.
 *
 * After v1 release, new properties can be added but MUST be denoted as optional and defaults should be handled. Everything else is a breaking change. That is, until I figure out a lean way to run migrations for these.
 */
type InternalTableSchema = Satisfies<
	{
		[InternalTableEnum.TableMeta]: GetLatestSchema<TableMetaSchemaEvolution>;
	},
	Record<InternalTableEnum, Schema>
>;

export type GetInternalTableSchema<TTableName extends InternalTableEnum> =
	InternalTableSchema[TTableName];

export const getInternalTable = <TTableName extends InternalTableEnum>(
	tableName: TTableName,
	trx: StorageTransaction,
): StorageTable<GetInternalTableSchema<TTableName>["shape"]> =>
	trx.table(tableName);
