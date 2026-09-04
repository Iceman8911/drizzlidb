import type { Tagged } from "type-fest";
import { DrizzlidbError } from "@/error";
import * as Result from "@/result";
import { getStableStringId } from "@/shared/serialize";
import { IDX_BUILDER_INITIALIZERS, IdxBuilderTypeEnum } from "../index-builder";
import type { TableColumnRecord } from "../shared/types/column";
import type { MigrationOperation } from "./builder";

export type MigrationOperationHash = Tagged<string, "migration-operation-hash">;
export type MigrationHash = ReadonlyArray<MigrationOperationHash>;

const castToMigrationOperationHash = (val: unknown): MigrationOperationHash =>
	getStableStringId(val) as MigrationOperationHash;

/** Hash a given migration operation.
 *
 * Requires the table column record schema so callbacks requiring them can be resolved (callbacks can't be easily hashed directly)
 */
export const hashMigrationOperation = (
	operation: MigrationOperation,
	columns: Readonly<TableColumnRecord>,
): MigrationOperationHash => {
	switch (operation.type) {
		case "addColumn":
		case "alterColumn":
		case "dropColumn":
		case "renameColumn":
		case "renameIndex":
		case "dropIndex":
			return castToMigrationOperationHash(operation);
		case "addIndex": {
			const builtIdxs = operation
				.op(columns, IDX_BUILDER_INITIALIZERS)
				.map((builder) => {
					const idx = builder["~build"]();

					if (idx.type === IdxBuilderTypeEnum.PK) return idx;

					const { columnLikes, type, didAutoName, name, isUnique } = idx;

					// If the index name was auto-generated, we don't include it, so future library updates accidentally break the hash
					if (didAutoName) return { columnLikes, isUnique, type };

					// Manually named index, so it's safe to include
					return { columnLikes, isUnique, name, type };
				});

			return castToMigrationOperationHash(builtIdxs);
		}
		default:
			throw DrizzlidbError.fromNever(operation);
	}
};

type MigrationOperationHashComparisonResult = Result.Result<
	true,
	/** Offset from the start of the base hash where the divergence was identified */
	number
>;

export const compareMigrationOperationHash = (
	baseHash: MigrationOperationHash,
	newHash: MigrationOperationHash,
): MigrationOperationHashComparisonResult => {
	if (baseHash === newHash) return Result.ok(true);

	const baseHashLength = baseHash.length;

	for (let i = 0; i < baseHashLength; i++) {
		if (baseHash[i] !== newHash[i]) return Result.err(i);
	}

	return Result.err(baseHashLength);
};
