import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import {
	constructObjectWithKeyPathAndValue,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
	RESERVED_ROW_METADATA_IDENTIFIER,
} from "../../shared";
import type { GenericObject } from "../../shared/types/util";
import { getIndexableFromAdapterKey } from ".";
import type { RowMetadata, RowWithMetadata } from "./types";

const isPlainObject = (value: unknown): value is GenericObject => {
	return (
		value !== null &&
		typeof value === "object" &&
		Object.getPrototypeOf(value) === Object.prototype
	);
};

const deepMerge = (
	target: GenericObject,
	source: GenericObject,
): GenericObject => {
	if (!isPlainObject(target) || !isPlainObject(source)) {
		return source;
	}

	const result = { ...target };

	for (const key in source) {
		const sourceValue = source[key];
		const targetValue = target[key];

		result[key] =
			isPlainObject(targetValue) && isPlainObject(sourceValue)
				? deepMerge(targetValue, sourceValue)
				: sourceValue;
	}

	return result;
};

/** e.g `{ foo: boolean }` -> `{ foo: true, __meta__: { foo: 1 } }` */
export const attachMetadataToRow = <T extends GenericObject>(
	row: T,
	keyPathsWithIdxsToMakeMetadataOf: Iterable<string>,
): T & RowWithMetadata => {
	const metadata: RowMetadata = { idx: {} };

	for (const path of keyPathsWithIdxsToMakeMetadataOf) {
		const val = getValueAtKeyPathInObject(row, path);

		if (isValidAdapterKey(val)) {
			const idxDataToAttach = constructObjectWithKeyPathAndValue(
				path,
				getIndexableFromAdapterKey(val),
			);

			metadata.idx = deepMerge(metadata.idx, idxDataToAttach);
		} else {
			if (val != null)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InternalError,
					message: `Expected a valid adapter key at path "${path}". Got "${val}"`,
				});
		}
	}

	return { ...row, [RESERVED_ROW_METADATA_IDENTIFIER]: metadata };
};

export const detachMetadataFromRow = <T extends GenericObject>(row: T): T => {
	if (RESERVED_ROW_METADATA_IDENTIFIER in row) {
		const { [RESERVED_ROW_METADATA_IDENTIFIER]: metadata, ...rest } = row;

		return rest as T;
	}

	return row;
};
