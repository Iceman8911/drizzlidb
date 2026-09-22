import type { ReadonlyStorageTableRow, StorageTableRow } from "@/adapter/base";
import type { Column } from "@/column/base";
import { SerialColumn } from "@/column/serial";
import type { ColumnConfigComputation } from "@/column/shared/types/column-config";
import { createInternalError } from "@/shared/error";
import type { GenericObject } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import type {
	ReadonlyTableColumnRecord,
	TableColumnRecord,
} from "./types/column";

const resolveTableRowForInsertionOrUpdating = (
	rawRow: GenericObject,
	columnRecord: ReadonlyTableColumnRecord,
	mode: "insert" | "update",
): ReadonlyStorageTableRow => {
	const resolvedRow: StorageTableRow = {};

	for (const columnName in columnRecord) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const column = columnRecord[columnName]!;

		const rawRowValue = rawRow[columnName];

		if (mode === "update") {
			const resolvedValue = column["~onUpdate"](rawRowValue);

			// Absent plain keys must stay absent: the caller spreads this over the existing row, so an explicit `undefined` would erase stored values.
			if (isNotUndefined(resolvedValue))
				resolvedRow[columnName] = resolvedValue;
		} else {
			// If a column is serial (aka auto-incrementing primary key), and the given row doesn't have a key for it, the user is relying on the auto-key behaviour, so we don't handle it ourselves
			if (column instanceof SerialColumn && !(columnName in rawRow)) continue;

			resolvedRow[columnName] = column["~onInsert"](rawRowValue);
		}
	}

	return resolvedRow;
};

export const resolveTableRowForInsertion = (
	rawRow: GenericObject,
	columnRecord: ReadonlyTableColumnRecord,
): ReadonlyStorageTableRow =>
	resolveTableRowForInsertionOrUpdating(rawRow, columnRecord, "insert");

export const resolveTableRowForUpdating = (
	rawRow: GenericObject,
	columnRecord: ReadonlyTableColumnRecord,
): ReadonlyStorageTableRow =>
	resolveTableRowForInsertionOrUpdating(rawRow, columnRecord, "update");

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
		resolveColumnValueInTableRow(column, row),
	);

	const res = cb(...resolvedDeps);

	const nestedCacheWeakmap =
		computedColumnResolutionCache.get(row) ?? new WeakMap();

	nestedCacheWeakmap.set(computation, res);

	computedColumnResolutionCache.set(row, nestedCacheWeakmap);

	return res;
};

/** Resolves a single column value in a row, applying all necessary transformations and computations */
export const resolveColumnValueInTableRow = (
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
export const resolveTableRowForSelection = (
	row: ReadonlyStorageTableRow,
	columnRecord: TableColumnRecord,
): GenericObject => {
	const resolvedRow: GenericObject = {};

	for (const key in columnRecord) {
		// biome-ignore lint/style/noNonNullAssertion: <can't be nullish>
		const column = columnRecord[key]!;

		resolvedRow[key] = resolveColumnValueInTableRow(column, row);
	}

	return resolvedRow;
};
