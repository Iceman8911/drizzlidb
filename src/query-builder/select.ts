import type { UnionLength, ValueOf } from "type-fest";
import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { setValueAtKeyPathInObject } from "@/adapter/shared";
import type { Column } from "@/column/base";
import type {
	MultiTableRowData,
	SingleTableRowData,
} from "@/query/shared/row-data";
import { createInternalError, createInvalidQueryError } from "@/shared/error";
import type { GenericObject } from "@/shared/types/util";
import type { OrderByCondition } from "../query/conditions/order-by";
import { isNotUndefined } from "../shared/util";
import type { Table } from "../table";
import type {
	InferTableColumnRecordType,
	ReadonlyTableRecord,
} from "../table/shared/types/column";
import type { QueryBuilder, QueryBuilderConfig } from "./base";
import type {
	CustomDataReturnShapeColumnSchema,
	InferPossibleCustomDataReturnShapeColumnSchemaSelectType,
	NormalizedDataReturnShapeColumnSchemaArray,
} from "./shared/types";
import { QueryBuilderWithOrdering } from "./with-ordering";

interface SelectQueryBuilderState extends QueryBuilderConfig {
	limit?: number;
	offset?: number;
	orderBy?: ReadonlyArray<OrderByCondition>;
}

type DoesTableRecordASingleEntry<TTableRecord extends ReadonlyTableRecord> =
	UnionLength<ValueOf<TTableRecord>> extends 1 ? true : false;

type InferDefaultSelectDataFormat<TTableRecord extends ReadonlyTableRecord> =
	DoesTableRecordASingleEntry<TTableRecord> extends true
		? // Expose only that table's columns as a plain object
			InferTableColumnRecordType<ValueOf<TTableRecord>["columns"], "select">
		: // Map each table to their column data using their name. So stuff like { users: { <USERS COLUMN DATA> }, posts: { <POSTS COLUMN DATA> } }
			{
				[KTableName in keyof TTableRecord]: InferTableColumnRecordType<
					TTableRecord[KTableName]["columns"],
					"select"
				>;
			};

export class SelectQueryBuilder<
	const TTableRecord extends ReadonlyTableRecord,
	// cached helpers
	const TDefaultSelectDataFormat extends
		GenericObject = InferDefaultSelectDataFormat<TTableRecord>,
	const TAnyValidColumn extends Column = ValueOf<TTableRecord>["columns"],
> extends QueryBuilderWithOrdering<TTableRecord[string]> {
	protected override state_: SelectQueryBuilderState = {};

	constructor(
		mainTable_: Table,
		adapter: StorageAdapter,
		transaction?: StorageTransaction,
		private readonly otherTables_: ReadonlyMap<string, Table> = new Map(),
	) {
		super(mainTable_, adapter, transaction);
	}

	/**
	 * Executes the query.
	 *
	 * @returns an array of matched rows.
	 */
	all(): Promise<ReadonlyArray<TDefaultSelectDataFormat>>;

	/**
	 * Executes the query.
	 *
	 * @param dataFormat the user-provided format of columns to shape the returning data.
	 * @returns an array of matched rows after applying the format.
	 */
	all<
		const TDataFormat extends
			CustomDataReturnShapeColumnSchema<TAnyValidColumn>,
	>(
		dataFormat: TDataFormat,
	): Promise<
		InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TDataFormat>
	>;

	async all(): Promise<[]> {
		return [];
	}

	/**
	 * Executes the query.
	 *
	 * Prefer this if you only need the count of all matched rows, over `(await query.all()).length`, for better performance.
	 *
	 * @returns the count of all matched rows.
	 */
	async count(): Promise<number> {
		return 0;
	}

	// crossJoin() {}

	/**
	 * Executes the query.
	 *
	 * Prefer this if you only need the first matched row, over `(await query.all())[0]`, for better performance.
	 *
	 * @returns the first matched row, if any
	 */
	get(): Promise<TDefaultSelectDataFormat | undefined>;

	/**
	 * Executes the query.
	 *
	 * Prefer this if you only need the first matched row, over `(await query.all())[0]`, for better performance.
	 *
	 * @param dataFormat the user-provided format of columns to shape the returning data.
	 * @returns the first matched row after applying the format, if any.
	 */
	get<
		const TDataFormat extends
			CustomDataReturnShapeColumnSchema<TAnyValidColumn>,
	>(
		dataFormat: TDataFormat,
	): Promise<
		| InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TDataFormat>
		| undefined
	>;

	async get(): Promise<unknown> {
		return;
	}

	/**
	 * Executes the query.
	 *
	 * Prefer this if you only need the first matched row, over `(await query.all())[0]`, for better performance.
	 *
	 * @throws {DrizzlidbError} when no row matches.
	 * @returns the first matched row, if any.
	 */
	getOrThrow(): Promise<TDefaultSelectDataFormat>;

	/**
	 * Executes the query.
	 *
	 * Prefer this if you only need the first matched row, over `(await query.all())[0]`, for better performance.
	 *
	 * @param dataFormat the user-provided format of columns to shape the returning data.
	 * @throws {DrizzlidbError} when no row matches.
	 * @returns the first matched row after applying the format, if any.
	 */
	getOrThrow<
		const TDataFormat extends
			CustomDataReturnShapeColumnSchema<TAnyValidColumn>,
	>(
		dataFormat: TDataFormat,
	): Promise<
		InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TDataFormat>
	>;

	async getOrThrow(): Promise<unknown> {
		const result = await this.get();

		if (result) return result;

		throw createInvalidQueryError("No value found for '.get()' query");
	}

	// groupBy() {}

	// having() {}

	// innerJoin() {}

	// leftJoin() {}

	// rightJoin() {}

	/**
	 * Executes the query.
	 *
	 * Prefer this over `query.all()` for lazy iteration over large datasets.
	 *
	 * @returns a stream of matched rows.
	 */
	scan(): AsyncIterable<TDefaultSelectDataFormat>;

	/**
	 * Executes the query.
	 *
	 * Prefer this over `query.all()` for lazy iteration over large datasets.
	 *
	 * @param dataFormat the user-provided format of columns to shape the returning data.
	 * @returns a stream of matched rows after applying the format.
	 */
	scan<
		const TDataFormat extends
			CustomDataReturnShapeColumnSchema<TAnyValidColumn>,
	>(
		dataFormat: TDataFormat,
	): AsyncIterable<
		InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TDataFormat>
	>;

	async *scan(): AsyncIterable<unknown> {
		yield {};
	}

	override clone<TSelf extends SelectQueryBuilder<TTableRecord>>(): TSelf;
	override clone<TSelf extends QueryBuilder<ValueOf<TTableRecord>>>(): TSelf;
	override clone(): SelectQueryBuilder<TTableRecord> {
		const instance = new SelectQueryBuilder<TTableRecord>(
			this.table_,
			this.adapter_,
			this.transaction_,
			this.otherTables_,
		);

		instance.state_ = this.state_;

		return instance;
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
			if (this.table_.name !== tableName)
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

	protected override async runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<SingleTableRowData>
	> {
		return [];
	}
}
