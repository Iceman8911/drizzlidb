import type { SingleTableRowData } from "@/query/shared/row-data";
import type { Table } from "@/table";
import type { GenericObject } from "../shared/types/util";
import type { InferTableColumnRecordType } from "../table/shared/types/column";
import { QueryBuilderWithGenericExecutionAndOrdering } from "./with-execution";
import type { OrderedQueryBuilderConfig } from "./with-ordering";

interface UpdateQueryBuilderConfig extends OrderedQueryBuilderConfig {
	/** The partial payload (or a callback resolving to it) to overwrite properties in affected rows */
	set?: GenericObject | ((row: GenericObject) => GenericObject);
}

export class UpdateQueryBuilder<
	const TTable extends Table,
> extends QueryBuilderWithGenericExecutionAndOrdering<TTable> {
	protected override state_: UpdateQueryBuilderConfig = {};

	/**
	 * Set the partial payload for updating rows
	 *
	 * @param valueOrUpdater the partial payload to overwrite data with, or a callback called on relevant row that returns the aforementioned payload
	 * @returns this instance
	 */
	set(
		valueOrUpdater:
			| InferTableColumnRecordType<TTable["columns"], "update">
			| ((
					row: InferTableColumnRecordType<TTable["columns"], "select">,
			  ) => InferTableColumnRecordType<TTable["columns"], "update">),
	): this {
		if (this.state_.set) throw this.createDuplicateValueError_("set");

		this.state_.set = valueOrUpdater as never;

		return this;
	}

	async execute(): Promise<number> {
		return 0;
	}

	async run(): Promise<void> {}

	protected override async runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<SingleTableRowData>
	> {
		return [];
	}
}
