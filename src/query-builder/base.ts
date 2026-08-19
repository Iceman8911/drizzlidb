import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { setValueAtKeyPathInObject } from "@/adapter/shared";
import { Column } from "@/column/base";
import type { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type { SingleTableRowData } from "@/query/shared/row-data";
import { createInternalError, createInvalidQueryError } from "@/shared/error";
import type { Table } from "@/table";
import { InternalTableEnum } from "@/table/internal/enum";
import type { QueryCondition } from "../query/conditions/where";
import type { AtLeastOne, GenericObject } from "../shared/types/util";
import { isNotUndefined } from "../shared/util";
import type {
	CustomDataReturnShapeColumnSchema,
	NormalizedDataReturnShapeColumnSchema,
	NormalizedDataReturnShapeColumnSchemaArray,
} from "./shared/types";

export interface QueryBuilderConfig {
	normalizedDataReturnShape_?: NormalizedDataReturnShapeColumnSchemaArray;

	where_?: QueryCondition;
}

/** Contains common methods for the delete, insert, select, and update query builders */
export abstract class QueryBuilder<const TTable extends Table = Table> {
	protected state_: QueryBuilderConfig = {};

	private transactionScopedTableNames_: AtLeastOne<string>;

	constructor(
		/** The major table used for initialization */
		protected readonly table_: Table,
		protected readonly adapter_: StorageAdapter,
		protected readonly transaction_?: StorageTransaction,
	) {
		this.transactionScopedTableNames_ = [
			table_.name,
			...InternalTableEnum.$.values(),
		];
	}

	/**
	 * Returns a deep copy of the query builder. Useful when composing multiple queries since the other chaning methods mutate the state.
	 */
	clone<TSelf extends QueryBuilder>(this: TSelf): TSelf;
	clone(): QueryBuilder {
		const instance = new (
			this.constructor as new (
				...args: ConstructorParameters<typeof QueryBuilder>
			) => QueryBuilder
		)(this.table_, this.adapter_, this.transaction_);

		instance.state_ = this.state_;

		return instance;
	}

	/**
	 * Narrows the affected rows to those matching the given condition.
	 *
	 * Not calling this method matches all rows.
	 *
	 * @param condition the filtering condition
	 * @returns this instance
	 */
	where<TSelf extends QueryBuilder<TTable>>(
		this: TSelf,
		condition: QueryCondition,
	): TSelf {
		if (this.state_.where_) throw this.createDuplicateValueError_("where");

		this.state_.where_ = condition;

		return this;
	}

	/** ??? */
	prepare() {}

	protected abstract runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<SingleTableRowData>
	>;

	protected createDuplicateValueError_(
		name: string,
	): DrizzlidbError<typeof DrizzlidbErrorCodeEnum.InvalidQuery> {
		return createInvalidQueryError(`Duplicate '${name}' value`);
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
			if (this.table_.name !== tableName)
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
			this.transactionScopedTableNames_,
			"readwrite",
			cb,
		);
	}
}
