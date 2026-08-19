import type { Column } from "@/column/base";
import type { SingleTableRowData } from "@/query/shared/row-data";
import { createInvalidQueryError } from "@/shared/error";
import type { Table } from "@/table";
import { QueryBuilder } from "./base";
import type {
	CustomDataReturnShapeColumnSchema,
	InferPossibleCustomDataReturnShapeColumnSchemaSelectType,
} from "./shared/types";
import { QueryBuilderWithOrdering } from "./with-ordering";

export abstract class QueryBuilderWithGenericExecution<
	const TTable extends Table,
	// cached helpers
	const TAnyValidColumn extends Column = TTable["columns"],
> extends QueryBuilder<TTable> {
	/**
	 * Executes the query.
	 *
	 * @returns the number of affected rows.
	 */
	abstract execute(): Promise<number>;

	/**
	 * Executes the query.
	 *
	 * Will likely be faster than `.execute()`
	 *
	 * @returns nothing.
	 */
	abstract run(): Promise<void>;

	/**
	 * Executes the query, whilist optionally allowing the coption to specify the data format.
	 *
	 * @param dataFormat If provided, uses the provided format of columns to hape the returning data/
	 * @returns the affected rows after query execution.
	 */
	async returning<
		const TDataFormat extends
			CustomDataReturnShapeColumnSchema<TAnyValidColumn>,
	>(
		dataFormat?: TDataFormat,
	): Promise<
		ReadonlyArray<
			InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TDataFormat>
		>
	> {
		const results = await this.runQueryOnTableWhileReturningAffectedValues_();

		// If no custom shape is provided, assume the user wants the data as-is
		if (!dataFormat) return results as [];

		const normalizedSchema = this.normalizeDataReturnColumnSchema_(dataFormat);

		return results.map((result) =>
			this.deriveReturnDataShapeForSingleTableQueries_(
				result as SingleTableRowData,
				normalizedSchema,
			),
		) as [];
	}
}

export abstract class QueryBuilderWithGenericExecutionAndOrdering<
	const TTable extends Table,
> extends QueryBuilderWithOrdering<TTable> {
	/**
	 * Executes the query.
	 *
	 * @returns the number of affected rows.
	 */
	abstract execute(): Promise<number>;

	/**
	 * Executes the query.
	 *
	 * Will likely be faster than `.execute()`
	 *
	 * @returns nothing.
	 */
	abstract run(): Promise<void>;

	/**
	 * Must be called to explictly target all the rows in the table.
	 *
	 * Implictly omitting a `.where()` condition AND this will throw at runtime.
	 *
	 * @returns this instance
	 */
	all(): this {
		if (this.state_.where_)
			throw createInvalidQueryError(
				"Cannot target all rows when a filtering condition exists.",
			);

		this.state_.shouldAffectAll = true;

		return this;
	}

	/**
	 * Executes the query, whilist optionally allowing the coption to specify the data format.
	 *
	 * @param dataFormat If provided, uses the provided format of columns to hape the returning data/
	 * @returns the affected rows after query execution.
	 */
	declare returning: QueryBuilderWithGenericExecution<TTable>["returning"];
}

QueryBuilderWithGenericExecutionAndOrdering.prototype.returning =
	QueryBuilderWithGenericExecution.prototype.returning;
