import type { ReadonlyDeep } from "type-fest";
import type { ReadonlyStorageTableRow, StorageTableRow } from "@/adapter/base";
import {
	type AdapterValidKey,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "@/adapter/shared";
import { type Column, getFullKeyPathFromColumnLike } from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import type { ColumnConfigComputation } from "@/column/shared/types/column-config";
import { createInternalError } from "@/shared/error";
import type { AtLeastOne, GenericObject } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import type { TableColumnRecord } from "./types/column";

// TODO: Turn computed columns into getters on the row object itself.

// This cache soley exists for the case of multiple computed columns relying on each other.
const computedColumnResolutionCache = new WeakMap<
	ReadonlyStorageTableRow,
	WeakMap<ColumnConfigComputation, unknown>
>();

const resolveComputedColumn = (
	computation: ColumnConfigComputation,
	row: ReadonlyStorageTableRow,
): unknown => {
	const cachedValue = computedColumnResolutionCache.get(row)?.get(computation);

	if (isNotUndefined(cachedValue)) return cachedValue;

	const { cb, deps } = computation;

	// resolve dependencies
	const resolvedDeps = deps.map((column) =>
		resolveColumnInTableRow(column, row),
	);

	const res = cb(...resolvedDeps);

	const nestedCacheWeakmap =
		computedColumnResolutionCache.get(row) ?? new WeakMap();

	nestedCacheWeakmap.set(computation, res);

	computedColumnResolutionCache.set(row, nestedCacheWeakmap);

	return res;
};

/** Resolves a single column value in a row, applying all necessary transformations and computations */
export const resolveColumnInTableRow = (
	column: Column,
	row: ReadonlyStorageTableRow,
): unknown => {
	const {
		name,
		"~cfg": { codec, computation },
	} = column;

	const valueAtColumnName = row[name];

	if (computation) {
		if (computation.state === "pending")
			throw createInternalError(
				`Column '${name}' has a pending computation, but the table has not been built yet.`,
			);

		return resolveComputedColumn(computation.config, row);
	}

	if (!isNotUndefined(valueAtColumnName))
		throw createInternalError(
			`No value exists for column '${name}' in row with keys '${Object.keys(row).join(", ")}'`,
		);

	if (codec) {
		const { decode, isDecoded } = codec;

		return isDecoded(valueAtColumnName)
			? valueAtColumnName
			: decode(valueAtColumnName);
	}

	return valueAtColumnName;
};

/** The raw row value from a table needs to be resolved using the constraints and config provided by the column record schema, such as codec transformation, computed column resolution, etc  */
export const resolveTableRow = (
	row: ReadonlyStorageTableRow,
	columnRecord: TableColumnRecord,
): GenericObject => {
	const resolvedRow: GenericObject = {};

	for (const key in columnRecord) {
		// biome-ignore lint/style/noNonNullAssertion: <can't be nullish>
		const column = columnRecord[key]!;

		resolvedRow[key] = resolveColumnInTableRow(column, row);
	}

	return resolvedRow;
};

const getValueForColumnLikeInRow = (
	columnLike: ColumnLike,
	row: ReadonlyDeep<StorageTableRow>,
): AdapterValidKey | undefined => {
	const fullKeyPath = getFullKeyPathFromColumnLike(columnLike);

	const rowValueAtKeyPath = getValueAtKeyPathInObject(row, fullKeyPath);

	if (isValidAdapterKey(rowValueAtKeyPath)) return rowValueAtKeyPath;
};

export const getValueForColumnLikesInRow = (
	[firstColumnLike, ...otherColumnLikes]: AtLeastOne<ColumnLike>,
	row: ReadonlyDeep<StorageTableRow>,
): AdapterValidKey | undefined => {
	const firstColumnLikeRowValue = getValueForColumnLikeInRow(
		firstColumnLike,
		row,
	);

	if (!isNotUndefined(firstColumnLikeRowValue)) return;

	if (otherColumnLikes.length) {
		const keys: AdapterValidKey[] = [firstColumnLikeRowValue];

		for (const columnLike of otherColumnLikes) {
			const rowValue = getValueForColumnLikeInRow(columnLike, row);

			if (!isNotUndefined(rowValue)) return;

			keys.push(rowValue);
		}

		return keys;
	} else {
		// A non-composite primary key doesn't wrap it's adapter key
		return firstColumnLikeRowValue;
	}
};
