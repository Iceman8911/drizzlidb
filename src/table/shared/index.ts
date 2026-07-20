import type { StorageAdapter, StorageTransaction } from "@/adapter/base";
import { getFullKeyPathFromColumnLike } from "@/column/base";
import {
	IdxBuilderTypeEnum,
	type SecondaryKeyBuilderResult,
} from "../index-builder";

export const ensureIndexesAndConstraintsExist = async ({
	adapter,
	secondaryKeys,
	table,
	trx,
}: {
	secondaryKeys: Iterable<SecondaryKeyBuilderResult>;
	adapter: StorageAdapter;
	trx: StorageTransaction;
	table: string;
}): Promise<void> => {
	const idxCreationPromises: Promise<void>[] = [];

	for (const {
		columnLikes: [firstColumnLike, ...otherColumnLikes],
		name: idxName,
		type,
	} of secondaryKeys) {
		const doesIdxExist = await adapter.schema.hasIndex({
			name: idxName,
			table,
			trx,
		});

		if (!doesIdxExist) {
			idxCreationPromises.push(
				adapter.schema.createIndex({
					name: idxName,
					options: {
						multiEntry: type === IdxBuilderTypeEnum.MultiEntry,
						pathData: [
							getFullKeyPathFromColumnLike(firstColumnLike),
							...otherColumnLikes.map(getFullKeyPathFromColumnLike),
						],
						unique: type === IdxBuilderTypeEnum.Uniq,
					},
					table,
					trx,
				}),
			);
		}
	}

	await Promise.all(idxCreationPromises);
};
