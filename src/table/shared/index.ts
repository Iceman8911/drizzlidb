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

	for (const key of secondaryKeys) {
		const {
			columnLikes: [firstColumnLike, ...otherColumnLikes],
			name: idxName,
			type: indexType,
		} = key;

		const doesIdxExist = await adapter.schema.hasIndex({
			name: idxName,
			table,
			trx,
		});

		if (!doesIdxExist) {
			const isMultiEntry = indexType === IdxBuilderTypeEnum.MultiEntry;

			const isUnique =
				indexType === IdxBuilderTypeEnum.Uniq || (isMultiEntry && key.isUnique);

			idxCreationPromises.push(
				adapter.schema.createIndex({
					name: idxName,
					options: {
						multiEntry: isMultiEntry,
						pathData: [
							getFullKeyPathFromColumnLike(firstColumnLike),
							...otherColumnLikes.map(getFullKeyPathFromColumnLike),
						],
						unique: isUnique,
					},
					table,
					trx,
				}),
			);
		}
	}

	await Promise.all(idxCreationPromises);
};
