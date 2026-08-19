import type { ColumnLike } from "@/column/shared/column-like";
import type { QueryCondition } from "@/query/conditions/where";
import type { SingleTableRowData } from "@/query/shared/row-data";
import type { AtLeastOne, GenericObject } from "../shared/types/util";
import type { Table } from "../table";
import type { InferTableColumnRecordType } from "../table/shared/types/column";
import type { QueryBuilderConfig } from "./base";
import { QueryBuilderWithGenericExecution } from "./with-execution";

type TargetColumnLike = ColumnLike | AtLeastOne<ColumnLike>;

// TODO: Make this only allow unique constraints (primary keys and unique indexes)
type OnConflictConfig<
	TTable extends Table = Table,
	// Cached helpers
	TSelectShape extends GenericObject = InferTableColumnRecordType<
		TTable["columns"],
		"select"
	>,
	TUpdateShape extends GenericObject = InferTableColumnRecordType<
		TTable["columns"],
		"update"
	>,
> =
	| {
			/** If this insert conflicts with the unique constraint, skip this row. */
			do: "nothing";

			/** The target column-like(s) who's uniqueness will be compared with.
			 *
			 * For arrays, all included column-likes must conflict.
			 *
			 * When `undefined`, any uniqueness conflict skips the insert.
			 */
			target?: TargetColumnLike;
	  }
	| {
			/** If this insert conflicts with the unique constraint, find the conflicting existing row and update it. */
			do: "update";

			/** The target column-like(s) who's uniqueness will be compared with.
			 *
			 * For arrays, all included column-likes must conflict.
			 */
			target: TargetColumnLike;

			/**
			 * This describes what changes are made to the existing conflicting row.
			 *
			 * It's either a simple partial object, or a callback using both the pre-existing row's data and that of the blocked insert to produce the aforementioned partial.
			 */
			set:
				| TUpdateShape
				| ((
						preExistingRow: TSelectShape,
						blockedInsertRow: TSelectShape,
				  ) => TUpdateShape);

			/**
			 * **UNIMPLEMENTED**
			 *
			 * Restricts which unique constraint/index can be used as the conflict target.
			 *
			 * This is primarily useful for partial unique indexes, where the predicate
			 * distinguishes the intended unique constraint from other constraints on the
			 * same column(s).
			 *
			 * This does not control whether the conflicting row is updated; use `setWhere`
			 * for that.
			 */
			targetWhere?: QueryCondition;

			/**
			 * Restricts whether the conflicting existing row is actually updated.
			 *
			 * The conflict has already been detected before this condition is evaluated.
			 * If the condition is false, the `DO UPDATE` action becomes a no-op for that
			 * row.
			 *
			 * The condition may reference the conflicting existing row and the blocked
			 * insert row.
			 */
			setWhere?: QueryCondition;
	  };

interface InsertQueryBuilderConfig extends QueryBuilderConfig {
	onConflict_?: OnConflictConfig;
	/** Values to insert */
	values_?: AtLeastOne<GenericObject>;
}

export class InsertQueryBuilder<
	const TTable extends Table,
> extends QueryBuilderWithGenericExecution<TTable> {
	protected override state_: InsertQueryBuilderConfig = {};

	async execute(): Promise<number> {
		return 0;
	}

	async run(): Promise<void> {
		return;
	}

	/**
	 * What do do on conflicts with inserts.
	 *
	 * @param config discriminated union for config behavious
	 * @returns this instance
	 */
	onConflict(config: OnConflictConfig<TTable>): this {
		const stateOnConflictDo = this.state_.onConflict_?.do;

		if (stateOnConflictDo === config.do)
			throw this.createDuplicateValueError_(`onConflictDo${stateOnConflictDo}`);

		this.state_.onConflict_ = config;

		return this;
	}

	/**
	 * Accepts the intended new rows to add to the table.
	 *
	 * @param rows the new rows to insert
	 * @throws {DrizzlidbError} if this has already been called
	 * @returns this instance
	 */
	values(
		...rows: AtLeastOne<InferTableColumnRecordType<TTable["columns"], "insert">>
	): this {
		if (this.state_.values_) throw this.createDuplicateValueError_("values");

		this.state_.values_ = rows;

		return this;
	}

	protected async runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<SingleTableRowData>
	> {
		return [];
	}
}
