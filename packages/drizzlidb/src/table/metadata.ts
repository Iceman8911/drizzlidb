import type { StorageAdapter, StorageTable } from "../adapter/base";
import { custom, number, string } from "../column";
import { ColumnMetatableName, TableMetatableName } from "../shared/constants";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import { createTable } from "./table";

const { InternalError } = DrizzlidbErrorCodeEnum;

export const TableMetatable = createTable(
	TableMetatableName,
	{
		/** Table name */
		name: string().primary(),
		/** Table version */
		version: number(),
	},
	undefined,
	true,
);
export type TableMetatable = typeof TableMetatable.$infer;

/**
 *
 * @throws if the underlying table representation in the adapter doesn't exist. Likely if the table's `~init()` method hasn't been called.
 */
export const getInternalTableMetatable = async (
	adapter: StorageAdapter,
): Promise<StorageTable<TableMetatable["select"]>> => {
	const adapterTable =
		await adapter.schema.getTable<TableMetatable["select"]>(TableMetatableName);

	if (!adapterTable)
		throw new DrizzlidbError({
			code: InternalError,
			message: "Table metatable hasn't been initialized",
		});

	return adapterTable;
};

export const ColumnMetatable = createTable(
	ColumnMetatableName,
	{
		columnName: string(),
		/** Set of index names that include the column */
		indexes: custom<Set<string>, Set<string>>().codec({
			fromDb: (val) => val,
			toDb: (val) => val,
		}),
		tableName: string(),
	},
	(columns, { primary }) => [primary(columns.tableName, columns.columnName)],
	true,
);
export type ColumnMetatable = typeof ColumnMetatable.$infer;

/**
 *
 * @throws if the underlying table representation in the adapter doesn't exist. Likely if the table's `~init()` method hasn't been called.
 */
export const getInternalColumnMetatable = async (
	adapter: StorageAdapter,
): Promise<StorageTable<ColumnMetatable["select"]>> => {
	const adapterTable =
		await adapter.schema.getTable<ColumnMetatable["select"]>(
			TableMetatableName,
		);

	if (!adapterTable)
		throw new DrizzlidbError({
			code: InternalError,
			message: "Column metatable hasn't been initialized",
		});

	return adapterTable;
};
