import type { MigrationTransformRowsOperation } from "../builder";
import type { MigrationOperationExecutor } from "./shared";

// TODO: add defensive checking to ensure primary constraints haven't been altered
export const executeTransformRowsMigrationOperation: MigrationOperationExecutor<
	MigrationTransformRowsOperation
> = ({ op: { op }, row }) => op(row);
