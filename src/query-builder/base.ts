import type { UnionLength } from "type-fest";
import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { setValueAtKeyPathInObject } from "@/adapter/shared";
import { Column } from "@/column/base";
import type { OrderByCondition } from "@/query/conditions/order-by";
import type {
	MultiTableRowData,
	SingleTableRowData,
} from "@/query/shared/row-data";
import { createInternalError, createInvalidQueryError } from "@/shared/error";
import { InternalTableEnum } from "@/table/internal/enum";
import {
	type QueryCondition,
	QueryConditionMethods,
} from "../query/conditions/where";
import type { AtLeastOne, GenericObject } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	ReadonlyTableColumnRecord,
	ReadonlyTableRecord,
	TableColumnRecord,
} from "../table/shared/types/column";
import type { CustomDataReturnShapeColumnSchema } from "./shared/types";

type DoesTableRecordContainOnlyOneTable<
	TTableRecord extends ReadonlyTableRecord,
> = 1 extends UnionLength<keyof TTableRecord> ? true : false;

/** So { users: UsersTable } becomes { <Column record in UsersTable> }, { users: UsersTable, posts: PostsTable } becomes { users: <Column record in UsersTable>, posts: <Column record in PostsTable> } */
type ExposeColumnsInTableRecordAtTopLevel<
	TTableRecord extends ReadonlyTableRecord,
> =
	DoesTableRecordContainOnlyOneTable<TTableRecord> extends true
		? TTableRecord[string]["columns"]
		: {
				[KTableName in keyof TTableRecord]: TTableRecord[KTableName]["columns"];
			};

/** A record of table names pointing to column records for pre-existing tables */
interface StrippedTableColumnRecord {
	readonly [x: string]: ReadonlyTableColumnRecord;
}

/** Either a record of column records, or a record directly containing the records */
type PossibleTableColumnRecord =
	| StrippedTableColumnRecord
	| ReadonlyTableColumnRecord;

type NormalizedDataReturnShapeColumnSchema = {
	column_: Column;

	/** The path to the property in the normalized output */
	keyPath_: string;
};

/** A normalized view of {CustomDataReturnShapeColumnSchema} */
type NormalizedDataReturnShapeColumnSchemaArray =
	ReadonlyArray<NormalizedDataReturnShapeColumnSchema>;

export interface SharedQueryBuilderState {
	normalizedDataReturnShape_?: NormalizedDataReturnShapeColumnSchemaArray;

	orderBy?: OrderByCondition;

	where_?: QueryCondition;
}

/** Contains common methods for the delete, insert, select, and update query builders */
export abstract class QueryBuilder<
	const TTableRecord extends ReadonlyTableRecord = ReadonlyTableRecord,
	// Cached helpers
	const TStrippedTableRecord extends
		PossibleTableColumnRecord = ExposeColumnsInTableRecordAtTopLevel<TTableRecord>,
> {
	protected state_: SharedQueryBuilderState = {};

	private transactionScopedTableNamesCache_: AtLeastOne<string> | undefined;
	private strippedTableRecordCache_: PossibleTableColumnRecord | undefined;
	private numberOfTablesCache_: number | undefined;

	constructor(
		protected readonly tableRecord_: ReadonlyTableRecord,
		protected readonly adapter_: StorageAdapter,
		protected readonly transaction_?: StorageTransaction,
	) {}

	/** Returns a deep copy of the query builder. Useful when composing multiple queries since the other chaning methods mutate the state  */
	abstract clone(): QueryBuilder;

	abstract run(): Promise<unknown>;

	/** Define the row-matching query.
	 *
	 * If this is not specified, all table rows will be matched.
	 *
	 * @param rawConditionOrCallback The raw condition, or a callback that resolves to the condition
	 */
	where<TSelf extends QueryBuilder<TTableRecord>>(
		this: TSelf,
		rawConditionOrCallback:
			| QueryCondition
			| ((
					tables: TStrippedTableRecord,
					conditions: QueryConditionMethods,
			  ) => QueryCondition),
	): TSelf {
		if (this.state_.where_)
			throw createInvalidQueryError(`Duplicate 'where' condition`);

		const strippedTableRecord = this.getStrippedTableRecord_();

		this.state_.where_ =
			typeof rawConditionOrCallback === "function"
				? rawConditionOrCallback(
						strippedTableRecord as TStrippedTableRecord,
						QueryConditionMethods,
					)
				: rawConditionOrCallback;

		return this;
	}

	/** ??? */
	prepare() {}

	/** If, for any reason, more than one table exists in the builder, then an inner/left/right/cross join was called at some point */
	protected areJoinsInvolvedInQuery_(): boolean {
		return this.getNumberOfTables_() > 1;
	}

	// TODO: clarify this comment more
	/** If `dataShape` is `{ id: number(), fullName: string(), seed: bigint() }`, and `rowData` is `{ id: number(), name: string(), seed: bigint(), age: number(), email: string() }`, then we'll loop throw `dataShape` and construct a new object with the same keys (id, fullName, seed) and map over the right column data  (since column names are also their keys when fetched as a row.)
	 *
	 * @param rowData The data gotten from a table's row (after processing to deal with stuff like computed members) scoped within the table name. So { users: { <USER DATA COLUMNS> } }
	 */
	protected deriveReturnDataShapeForMultiTableQueries_(
		rowData: MultiTableRowData,
		normalizedSchema: NormalizedDataReturnShapeColumnSchemaArray,
	): GenericObject {
		let formattedData: GenericObject = {};

		for (const {
			column_: {
				name: columnName,
				table: { name: tableName },
			},
			keyPath_,
		} of normalizedSchema) {
			if (!this.tableRecord_[tableName])
				throw createInvalidQueryError(
					`Table '${tableName}' is not part of the query. Required by column '${columnName}'`,
				);

			const tableScopedData = rowData[tableName];

			if (!tableScopedData)
				throw createInternalError(
					`Table '${tableName}' has no data in join result. Present tables: '${Object.keys(rowData)}'`,
				);

			const value = tableScopedData[columnName];

			if (!isNotUndefined(value))
				throw createInternalError(
					`Row value missing for column '${columnName}'. Existing row keys: '${Object.keys(tableScopedData)}'`,
				);

			formattedData = setValueAtKeyPathInObject(keyPath_, value, formattedData);
		}

		return formattedData;
	}

	/** If `dataShape` is `{ id: number(), fullName: string(), seed: bigint() }`, and `rowData` is `{ id: number(), name: string(), seed: bigint(), age: number(), email: string() }`, then we'll loop throw `dataShape` and construct a new object with the same keys (id, fullName, seed) and map over the right column data  (since column names are also their keys when fetched as a row.).
	 *
	 * **NOTE**: This assumes that the row data was not from a the result of a multi-table query (no joins). So `rowData` is a "plain" object
	 *
	 * @param rowData The data gotten from a table's row (after processing to deal with stuff like computed members)
	 */
	protected deriveReturnDataShapeForSingleTableQueries_(
		rowData: SingleTableRowData,
		normalizedSchema: NormalizedDataReturnShapeColumnSchemaArray,
	): GenericObject {
		let formattedData: GenericObject = {};

		for (const {
			column_: {
				name: columnName,
				table: { name: tableName },
			},
			keyPath_,
		} of normalizedSchema) {
			if (!this.tableRecord_[tableName])
				throw createInvalidQueryError(
					`Table '${tableName}' is not part of the query. Required by column '${columnName}'`,
				);

			const value = rowData[columnName];

			if (!isNotUndefined(value))
				throw createInternalError(
					`Row value missing for column '${columnName}'. Existing row keys: '${Object.keys(rowData)}'`,
				);

			formattedData = setValueAtKeyPathInObject(keyPath_, value, formattedData);
		}

		return formattedData;
	}

	protected normalizeDataReturnColumnSchema_(
		desiredSchema: CustomDataReturnShapeColumnSchema,
		startingKeyPath: string = "",
	): NormalizedDataReturnShapeColumnSchemaArray {
		const normalized: NormalizedDataReturnShapeColumnSchema[] = [];

		for (const key in desiredSchema) {
			const resolvedKeyPath = startingKeyPath
				? `${startingKeyPath}.${key}`
				: key;

			// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
			const columnOrNested = desiredSchema[key]!;

			if (columnOrNested instanceof Column) {
				normalized.push({
					column_: columnOrNested,
					keyPath_: resolvedKeyPath,
				});
			} else {
				// Arbitrarily nested column record

				normalized.push(
					...this.normalizeDataReturnColumnSchema_(
						columnOrNested,
						resolvedKeyPath,
					),
				);
			}
		}

		return normalized;
	}

	protected async runQueryOnTable_<TReturnVal>(
		cb: (trx: StorageTransaction) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		// If the transaction exists, prefer it over initializing a new one
		if (this.transaction_) return cb(this.transaction_);

		return this.adapter_.trx(
			this.getTransactionScopedTableNames_(),
			"readwrite",
			cb,
		);
	}

	private getNumberOfTables_(): number {
		if (isNotUndefined(this.numberOfTablesCache_))
			return this.numberOfTablesCache_;

		this.numberOfTablesCache_ = Object.keys(this.tableRecord_).length;

		return this.numberOfTablesCache_;
	}

	private getTransactionScopedTableNames_(): AtLeastOne<string> {
		if (this.transactionScopedTableNamesCache_)
			return this.transactionScopedTableNamesCache_;

		const transactionScopedTableNames: string[] = [
			...InternalTableEnum.$.values(),
		];

		for (const tableName in this.tableRecord_) {
			transactionScopedTableNames.push(tableName);
		}

		if (!transactionScopedTableNames.length)
			throw createInternalError(`No tables given to builder`);

		this.transactionScopedTableNamesCache_ =
			transactionScopedTableNames as never;

		return this.transactionScopedTableNamesCache_;
	}

	private getStrippedTableRecord_(): PossibleTableColumnRecord {
		if (this.strippedTableRecordCache_) return this.strippedTableRecordCache_;

		const [firstTable, ...otherTables] = Object.values(this.tableRecord_);

		if (!firstTable) throw createInternalError("Received empty table record");

		/** Multiple tables, so create a record of column records */
		if (otherTables.length) {
			const strippedTableRecord: TableColumnRecord = {
				[firstTable.name]: firstTable.c,
			};

			for (const table of otherTables) {
				strippedTableRecord[table.name] = table.c;
			}

			this.strippedTableRecordCache_ = strippedTableRecord;

			return strippedTableRecord;
		}

		// Only one table, so directly return the column records at top-level, for user convenience
		else {
			this.strippedTableRecordCache_ = firstTable.c;

			return firstTable.c;
		}
	}
}
