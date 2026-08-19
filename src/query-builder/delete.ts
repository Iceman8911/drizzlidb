import type { AnyTableRowData } from "@/query/shared/row-data";
import type { Table } from "@/table";
import { QueryBuilderWithGenericExecutionAndOrdering } from "./with-execution";
import type { OrderedQueryBuilderConfig } from "./with-ordering";

interface DeleteQueryBuilderConfig extends OrderedQueryBuilderConfig {}

export class DeleteQueryBuilder<
	const TTable extends Table,
> extends QueryBuilderWithGenericExecutionAndOrdering<TTable> {
	protected override state_: DeleteQueryBuilderConfig = {};

	async execute(): Promise<number> {
		return 0;
	}

	async run(): Promise<void> {
		return;
	}

	protected async runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<AnyTableRowData>
	> {
		return [];
	}
}
