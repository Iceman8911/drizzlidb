import type { MigrationTransformRowsOperation } from "../builder";
import type { MigrationOperationExecutor } from "./shared";

export const executeTransformRowsMigrationOperation: MigrationOperationExecutor<
	MigrationTransformRowsOperation
> = ({ op }, row) => op(row);
