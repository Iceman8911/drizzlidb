import type { StorageTableRow } from "@/adapter/base";
import type { Column } from "@/column/base";
import type { ColumnConfigComputation } from "@/column/shared/types/column-config";
import { createInternalError } from "@/shared/error";
import type { GenericObject } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import type { TableColumnRecord } from "./types/column";

type ReadonlyRawTableRow = Readonly<StorageTableRow>;

// TODO: Turn computed columns into getters on the row object itself.

// This cache soley exists for the case of multiple computed columns relying on each other.
const computedColumnResolutionCache = new WeakMap<
	ReadonlyRawTableRow,
	WeakMap<ColumnConfigComputation, unknown>
>();

const resolveComputedColumn = (
	computation: ColumnConfigComputation,
	row: ReadonlyRawTableRow,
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
	row: ReadonlyRawTableRow,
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
	row: ReadonlyRawTableRow,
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
