import type {
	ReadonlyStorageTableRow,
	StorageTable,
	StorageTableRow,
} from "@/adapter/base";
import {
	type AdapterValidKey,
	compareAdapterKeys,
	getIdFromAdapterKey,
} from "@/adapter/shared";
import {
	areColumnLikesEqual,
	getColumnFromColumnLike,
	getTableFromColumnLike,
} from "@/column/base";
import { SerialColumn } from "@/column/serial";
import type { ColumnLike } from "@/column/shared/column-like";
import type { QueryCondition } from "@/query/conditions/where";
import type { SingleTableRowData } from "@/query/shared/row-data";
import {
	createInternalError,
	createInvalidQueryError,
	createInvalidSchemaError,
} from "@/shared/error";
import { getValueTypeName, isArray, isNotUndefined } from "@/shared/util";
import {
	type AnyConventionallyUniqueIndex,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
	isColumnLikeLeftmostInIndex,
} from "@/table/index-util";
import { getAdapterKeyForColumnLikesInRow } from "@/table/shared/row";
import {
	resolveTableRowForInsertion,
	resolveTableRowForSelection,
	resolveTableRowForUpdating,
} from "@/table/shared/row-resolution";
import type { AtLeastOne, GenericObject } from "../shared/types/util";
import type { Table } from "../table";
import type {
	InferTableColumnRecordType,
	TableColumnRecord,
} from "../table/shared/types/column";
import type { QueryBuilderConfig } from "./base";
import { QueryBuilderWithGenericExecution } from "./with-execution";

type TargetColumnLike = ColumnLike | AtLeastOne<ColumnLike>;

type TargetColumnLikeInput<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = TargetColumnLike | ((columns: TColumnRecord) => TargetColumnLike);

const resolveTargetColumnLikeInput = (
	input: TargetColumnLikeInput,
	columnRecord: TableColumnRecord,
): TargetColumnLike =>
	typeof input === "function" ? input(columnRecord) : input;

// TODO: Make this only allow unique constraints (primary keys and unique indexes)
type OnConflictConfigInput<
	TTable extends Table = Table,
	// Cached helpers
	TColumnRecord extends TableColumnRecord = TTable["columns"],
	TSelectShape extends GenericObject = Readonly<
		InferTableColumnRecordType<TColumnRecord, "select">
	>,
	TUpdateShape extends GenericObject = Readonly<
		InferTableColumnRecordType<TColumnRecord, "update">
	>,
	TInsertShape extends GenericObject = Readonly<
		InferTableColumnRecordType<TColumnRecord, "insert">
	>,
> =
	| {
			/** If this insert conflicts with the unique constraint, skip this row. */
			do: "nothing";

			/** The target column-like(s) who's uniqueness (primary or unique seconday key) will be compared with.
			 *
			 * For arrays, all included column-likes must conflict.
			 *
			 * If the given target does not resolve to at least one unique constaint, an error will be thrown.
			 *
			 * When `undefined`, any uniqueness conflict skips the insert.
			 *
			 * NOTE: Unique multi-entry indexes are NOT SUPPORTED yet due to differing semantics.
			 */
			target?:
				| TargetColumnLike
				| ((columns: TColumnRecord) => TargetColumnLike);
	  }
	| {
			/** If this insert conflicts with the unique constraint, find the conflicting existing row and update it. */
			do: "update";

			/** The target column-like(s) who's uniqueness will be compared with.
			 *
			 * For arrays, all included column-likes must conflict.
			 *
			 * If the given target does not resolve to at least one unique constaint, an error will be thrown.
			 *
			 * NOTE: Unique multi-entry indexes are NOT SUPPORTED yet due to differing semantics.
			 */
			target: TargetColumnLike | ((columns: TColumnRecord) => TargetColumnLike);

			/**
			 * This describes what changes are made to the existing conflicting row.
			 *
			 * It's either a simple partial object, or a callback using both the pre-existing row's data (decoded as if you had called a `select` operation) and that of the blocked insert (as it was given into the query, without any transforamtion (so no defaults  or updates get applied)) to produce the aforementioned partial.
			 *
			 * The partial is applied to the pre-existing row and the blocked insert is skipped.
			 *
			 * NOTE: Mutating the parameter in the callback may produce undefined behaviour.
			 */
			set:
				| TUpdateShape
				| ((
						preExistingRow: TSelectShape,
						blockedInsertRow: TInsertShape,
				  ) => TUpdateShape);

			/**
			 * **UNIMPLEMENTED**
			 *
			 * Restricts which unique constraint/index can be used as the conflict target.
			 *
			 * This is primarily useful for partial unique indexes, where the predicate
			 * distinguishes the intended unique constraint from other constraints on the
			 * same column(s).
			 *
			 * This does not control whether the conflicting row is updated; use `setWhere`
			 * for that.
			 */
			targetWhere?: QueryCondition;

			/**
			 * Restricts whether the conflicting existing row is actually updated.
			 *
			 * The conflict has already been detected before this condition is evaluated.
			 * If the condition is false, the `DO UPDATE` action becomes a no-op for that
			 * row.
			 *
			 * The callback may reference the conflicting existing row and the blocked
			 * insert row.
			 */
			setWhere?: (
				preExistingRow: TSelectShape,
				blockedInsertRow: TInsertShape,
			) => boolean;
	  };

type ResolvedOnConflictConfig =
	| {
			do: "nothing";
			target?: TargetColumnLike;
	  }
	| {
			do: "update";
			target: TargetColumnLike;

			set:
				| GenericObject
				| ((
						preExistingRow: GenericObject,
						blockedInsertRow: GenericObject,
				  ) => GenericObject);

			targetWhere?: QueryCondition;

			setWhere?: (
				preExistingRow: GenericObject,
				blockedInsertRow: GenericObject,
			) => boolean;
	  };

interface InsertQueryBuilderConfig extends QueryBuilderConfig {
	onConflict_?: ResolvedOnConflictConfig;

	/** Values to insert */
	values_?: AtLeastOne<GenericObject>;
}

export class InsertQueryBuilder<
	const TTable extends Table,
> extends QueryBuilderWithGenericExecution<TTable> {
	protected override state_: InsertQueryBuilderConfig = {};

	async execute(): Promise<number> {
		return (await this.runInsertQueryWhileReturningKeys_()).length;
	}

	async run(): Promise<void> {
		await this.runInsertQueryWhileReturningKeys_();
	}

	/**
	 * What do do on conflicts with inserts.
	 *
	 * @param config discriminated union for config behavious
	 * @returns this instance
	 */
	onConflict(config: OnConflictConfigInput<TTable>): this {
		const stateOnConflictDo = this.state_.onConflict_?.do;

		const { do: doAction, target } = config;

		if (stateOnConflictDo === doAction)
			throw this.createDuplicateValueError_(`onConflictDo${doAction}`);

		const { name: expectedTableName, c: columnRecord } = this.table_;

		const resolvedTarget = target
			? resolveTargetColumnLikeInput(target, columnRecord)
			: target;

		// Ensure that all column likes target the table for this builder
		for (const columnLike of resolvedTarget
			? isArray(resolvedTarget)
				? resolvedTarget
				: [resolvedTarget]
			: []) {
			const columnLikeTableName = getTableFromColumnLike(columnLike).name;

			if (expectedTableName !== columnLikeTableName)
				throw createInvalidQueryError(
					`Target column-like must share the same table with the query. Expected '${expectedTableName}'. Got '${columnLikeTableName}'`,
				);
		}

		//@ts-expect-error Some dumb generic error issue
		this.state_.onConflict_ =
			// Comment here solely to shift this to the next line so I can be sure that the type error exists only at the assignment
			Object.assign({}, config, { target: resolvedTarget });

		return this;
	}

	/**
	 * Accepts the intended new rows to add to the table.
	 *
	 * @param rows the new rows to insert
	 * @throws {DrizzlidbError} if this has already been called
	 * @returns this instance
	 */
	values(
		...rows: AtLeastOne<InferTableColumnRecordType<TTable["columns"], "insert">>
	): this {
		if (this.state_.values_) throw this.createDuplicateValueError_("values");

		this.state_.values_ = rows;

		return this;
	}

	protected async runQueryOnTableWhileReturningAffectedValues_(): Promise<
		ReadonlyArray<SingleTableRowData>
	> {
		const { name, columns } = this.table_;

		const insertedKeys = await this.runInsertQueryWhileReturningKeys_();

		const insertedRows = await this.runQueryOnTable_((trx) =>
			trx.table(name).getMany(insertedKeys),
		);

		const resolvedRows: SingleTableRowData[] = [];

		for (const insertedRow of insertedRows) {
			if (insertedRow) {
				resolvedRows.push(resolveTableRowForSelection(insertedRow, columns));
			}
		}

		return resolvedRows;
	}

	/** Runs the insertion query and returns the primary keys of inserted rows */
	private async runInsertQueryWhileReturningKeys_(): Promise<
		ReadonlyArray<AdapterValidKey>
	> {
		return this.runQueryOnTable_(async (trx) => {
			const {
				table_,
				state_: { onConflict_, values_ = [] },
			} = this;

			const { name, columns: columnRecord } = table_;

			const storageTable = trx.table(name);

			return onConflict_
				? insertRowsWithOnConflict(
						columnRecord,
						values_,
						table_,
						storageTable,
						onConflict_,
					)
				: insertRowsWithoutOnConflict(columnRecord, values_, storageTable);
		});
	}
}

const getAllUniqueIndexesFromTable = ({
	pk,
	skMap,
}: Table): ReadonlyArray<AnyConventionallyUniqueIndex> => {
	const uniqueIndexes: AnyConventionallyUniqueIndex[] = [pk];

	for (const [_, secondaryKey] of skMap) {
		if (isIndexConventionallyUnique(secondaryKey))
			uniqueIndexes.push(secondaryKey);
	}

	return uniqueIndexes;
};

/**
 * Tries to find an appropriate unique constraint for a given column-like(s). It must be directly queryable.
 *
 * Could prolly be optimized more later :p
 */
const getUniqueNonMultiEntryIndexForTarget = (
	target: TargetColumnLike,
): AnyConventionallyUniqueIndex => {
	if (isArray(target)) {
		// Must find a composite unique index  (either primary or unique secondary)
		const [firstColumnLike] = target;
		const targetColumnLikeLength = target.length;

		const relevantIndexesForFirstColumnLike =
			getRelevantIndexesForColumnLike(firstColumnLike);

		for (const index of relevantIndexesForFirstColumnLike) {
			const indexColumnLikes = index.columnLikes;

			if (
				isIndexConventionallyUnique(index) &&
				indexColumnLikes.length >= targetColumnLikeLength &&
				// All the column-likes must be found at the start / leftmost. Since each column-like in an index is guranteed to be unique, this should work
				indexColumnLikes
					.slice(0, targetColumnLikeLength)
					.every((indexColumnLike) =>
						target.some((targetColumnLike) =>
							areColumnLikesEqual(indexColumnLike, targetColumnLike),
						),
					) &&
				// Trailing column-likes, if any, must not be nullable
				!indexColumnLikes
					.slice(targetColumnLikeLength)
					.some(
						(indexColumnLike) =>
							getColumnFromColumnLike(indexColumnLike)["~cfg"].isNullable,
					)
			)
				return index;
		}
	} else {
		const relevantIndexes = getRelevantIndexesForColumnLike(target);

		for (const index of relevantIndexes) {
			const indexColumnLikes = index.columnLikes;

			// Only bother if the index is unique and can directly query the full range of the column-like
			if (
				isIndexConventionallyUnique(index) &&
				isColumnLikeLeftmostInIndex(indexColumnLikes, target) &&
				!isAnyOtherColumnLikeInIndexNullable(indexColumnLikes, target)
			)
				return index;
		}
	}

	throw createInvalidSchemaError(
		`No valid unique constraint found for ${isArray(target) ? `targets '${target.map((target) => getColumnFromColumnLike(target).name)}'` : `target '${getColumnFromColumnLike(target).name}'`}`,
	);
};

const _extractValidAdapterKeyFromRowViaUniqueIndexColumnLikesCache =
	new WeakMap<
		ReadonlyStorageTableRow,
		WeakMap<AtLeastOne<ColumnLike>, AdapterValidKey>
	>();

const extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes = (
	columnLikes: AtLeastOne<ColumnLike>,
	row: ReadonlyStorageTableRow,
): AdapterValidKey => {
	const nestedWeakMap =
		_extractValidAdapterKeyFromRowViaUniqueIndexColumnLikesCache.get(row) ??
		new WeakMap();

	const cachedValue = nestedWeakMap?.get(columnLikes);

	if (isNotUndefined(cachedValue)) return cachedValue;

	const extractedRowVal = getAdapterKeyForColumnLikesInRow(columnLikes, row);

	if (!isNotUndefined(extractedRowVal))
		throw createInternalError(
			`Failed to extract a valid adapter key for '${columnLikes.map((columnLike) => getColumnFromColumnLike(columnLike).name)}'. Got '${extractedRowVal}' of type '${getValueTypeName(extractedRowVal)}'`,
		);

	nestedWeakMap.set(columnLikes, extractedRowVal);

	_extractValidAdapterKeyFromRowViaUniqueIndexColumnLikesCache.set(
		row,
		nestedWeakMap,
	);

	return extractedRowVal;
};

const doRowsConflict = (
	target: TargetColumnLike,
	row1: ReadonlyStorageTableRow,
	row2: ReadonlyStorageTableRow,
): boolean => {
	const resolvedColumnLikes = isArray(target) ? target : ([target] as const);

	const extractedRow1Key =
		extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
			resolvedColumnLikes,
			row1,
		);
	const extractedRow2Key =
		extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
			resolvedColumnLikes,
			row2,
		);

	return compareAdapterKeys(extractedRow1Key, extractedRow2Key) === 0;
};

/** The target focuses on a primary-key serial column, but the given row doesn't have an explict key, so it instead relies on the auto-generator from indexedDB. So until I eventually add a way to track the auto-generator (unlikely), these rows will be skipped for conflict checks */
const isRelyingOnAutoGeneratedSerialPrimaryKey = (
	target: TargetColumnLike,
	row: ReadonlyStorageTableRow,
): boolean => {
	const columnLikes = isArray(target) ? target : [target];

	// Serial primary keys cannot be composite
	if (columnLikes.length !== 1) return false;

	const column = getColumnFromColumnLike(columnLikes[0]);

	if (!(column instanceof SerialColumn)) return false;

	if (isNotUndefined(row[column.name])) return false;

	return true;
};

const findConflictsForRow = async (
	row: ReadonlyStorageTableRow,
	comparisonTarget: TargetColumnLike | undefined,
	table: Table,
	storageTable: StorageTable,
): Promise<ReadonlyArray<ReadonlyStorageTableRow>> => {
	if (comparisonTarget) {
		// If the row is missing it's primary-key, conflicts are unsupported
		if (isRelyingOnAutoGeneratedSerialPrimaryKey(comparisonTarget, row))
			return [];

		const uniqueIndex = getUniqueNonMultiEntryIndexForTarget(comparisonTarget);

		const queryableKey = extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
			uniqueIndex.columnLikes,
			row,
		);

		const fetchedRows = await (uniqueIndex.type === IdxBuilderTypeEnum.PK
			? storageTable
			: storageTable.index(uniqueIndex.name)
		).getAll({
			range: { only: queryableKey },
		});

		return fetchedRows.filter((fetchedRow) =>
			doRowsConflict(comparisonTarget, row, fetchedRow),
		);
	} else {
		// Any uniqueness conflict (primary key / unique index) counts
		const uniqueIndexes = getAllUniqueIndexesFromTable(table);

		const arrayOfFetchedRows = await Promise.all(
			uniqueIndexes.map(
				async (uniqueIndex) =>
					[
						// So we compare and filter each batch
						uniqueIndex.columnLikes,

						// If the row is missing it's primary-key, conflicts are unsupported
						isRelyingOnAutoGeneratedSerialPrimaryKey(
							uniqueIndex.columnLikes,
							row,
						)
							? []
							: await (uniqueIndex.type === IdxBuilderTypeEnum.PK
									? storageTable
									: storageTable.index(uniqueIndex.name)
								).getAll({
									range: {
										only: extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
											uniqueIndex.columnLikes,
											row,
										),
									},
								}),
					] as const,
			),
		);

		const filteredRows: StorageTableRow[] = [];
		const filteredRowPrimaryKeyIds = new Set<string>();

		const tablePrimaryKeyColumnLikes = table.pk.columnLikes;

		for (const [columnLikes, fetchedRows] of arrayOfFetchedRows) {
			for (const fetchedRow of fetchedRows) {
				const fetchedRowPrimaryKeyId = getIdFromAdapterKey(
					extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
						tablePrimaryKeyColumnLikes,
						fetchedRow,
					),
				);

				if (
					!filteredRowPrimaryKeyIds.has(fetchedRowPrimaryKeyId) &&
					doRowsConflict(columnLikes, row, fetchedRow)
				) {
					filteredRows.push(fetchedRow);
					filteredRowPrimaryKeyIds.add(fetchedRowPrimaryKeyId);
				}
			}
		}

		return filteredRows;
	}
};

/** Could be faster depending on the implementation */
const insertRowsWithoutOnConflict = async (
	columnRecord: TableColumnRecord,
	rawRows: ReadonlyArray<GenericObject>,
	storageTable: StorageTable,
): Promise<ReadonlyArray<AdapterValidKey>> =>
	storageTable.addMany(
		rawRows.map((rawRow) => ({
			row: resolveTableRowForInsertion(rawRow, columnRecord),
		})),
	);

const insertRowsWithOnConflict = async (
	columnRecord: TableColumnRecord,
	rawRows: ReadonlyArray<GenericObject>,
	table: Table,
	storageTable: StorageTable,
	onConflict: ResolvedOnConflictConfig,
): Promise<ReadonlyArray<AdapterValidKey>> => {
	const tablePrimaryKeyColumnLikes = table.pk.columnLikes;

	/** To ensure we don't return keys for the same row when it is updated by multiple conflicts */
	const updatedKeyIds = new Set<string>();
	const upsertedKeys: AdapterValidKey[] = [];

	for (const rawRow of rawRows) {
		const convertedRow = resolveTableRowForInsertion(rawRow, columnRecord);

		const conflictingRows = await findConflictsForRow(
			convertedRow,
			onConflict.target,
			table,
			storageTable,
		);

		if (!conflictingRows.length) {
			upsertedKeys.push(await storageTable.add(convertedRow));
			continue;
		}

		// skip row
		if (onConflict.do === "nothing") continue;

		// biome-ignore lint/correctness/noUnusedVariables: <targetWhere is currently UNIMPLEMENTED until I figure out partial indexes>
		const { set, setWhere, targetWhere } = onConflict;

		const isUpdateAnObjectPartial = typeof set !== "function";

		// update the conflicting (pre-existing) row
		for (const conflictingRow of conflictingRows) {
			const resolvedConflictingRow = resolveTableRowForSelection(
				conflictingRow,
				columnRecord,
			);

			const shouldUpdate = setWhere
				? setWhere(resolvedConflictingRow, rawRow)
				: true;

			if (shouldUpdate) {
				const conflictingRowPrimaryKey =
					extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
						tablePrimaryKeyColumnLikes,
						conflictingRow,
					);

				const rawUpdatePayload = isUpdateAnObjectPartial
					? set
					: // We pass the raw row as-is so it's exactly what the user inputted
						set(resolvedConflictingRow, rawRow);

				const processedUpdatePayload = resolveTableRowForUpdating(
					rawUpdatePayload,
					columnRecord,
				);

				const updatedRow: ReadonlyStorageTableRow = {
					...conflictingRow,
					...processedUpdatePayload,
				};

				const updatedRowPrimaryKey =
					extractValidAdapterKeyFromRowViaUniqueIndexColumnLikes(
						tablePrimaryKeyColumnLikes,
						updatedRow,
					);

				// The primary key was changed by the update so remove the old row, and re-insert
				if (
					compareAdapterKeys(conflictingRowPrimaryKey, updatedRowPrimaryKey) !==
					0
				) {
					await storageTable.delete(conflictingRowPrimaryKey);

					// In case we have multiple values to insert, and at least one was deemed "out-of-date" after insertion, and a conflict
					updatedKeyIds.delete(getIdFromAdapterKey(conflictingRowPrimaryKey));

					// .add() is used so that we don't accidentally overwrite an unrelated row
					await storageTable.add(updatedRow);
				}
				// both rows have the same primary key so we can freely overwrite
				else {
					await storageTable.put(updatedRow);
				}

				const updatedRowKeyId = getIdFromAdapterKey(updatedRowPrimaryKey);

				// Ensure we don't keep multiple copies of keys of the row that was updated
				if (!updatedKeyIds.has(updatedRowKeyId)) {
					upsertedKeys.push(updatedRowPrimaryKey);
					updatedKeyIds.add(updatedRowKeyId);
				}
			}
		}
	}

	return upsertedKeys;
};
