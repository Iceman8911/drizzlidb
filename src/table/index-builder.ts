import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { IsNever, Tagged, Writable } from "type-fest";
import type {
	ColumnLike,
	GetColumnFromColumnLike,
	IsColumnLikeIndexable,
} from "@/column/shared/column-like";
import type { ColumnWithKeyPath } from "@/column/shared/keypath";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type { AtLeastOne, JoinUnion } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import type { ArrayColumn } from "../column/array";
import {
	areColumnLikesEqual,
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
	isColumnLikeIndexable,
} from "../column/base";
import { SerialColumn } from "../column/serial";
import { createInvalidSchemaError } from "../shared/error";
import type { TableColumnRecord } from "./shared/types/column";

export type IdxName<TName extends string = string> = Tagged<TName, "idx-name">;

export type ExtractStringFromIdxName<TIdxName extends IdxName> =
	TIdxName extends IdxName<infer RStringName> ? RStringName : never;

export const createIdxName = <T extends string>(name: T): IdxName<T> =>
	name as IdxName<T>;

type ColumnLikeArray = ReadonlyArray<ColumnLike>;
type AtLeastOneColumnLike = AtLeastOne<ColumnLike>;

type IdxBuilderInitializer = (idxName?: string) => IdxBuilder;

export const IdxBuilderTypeEnum = MinimalEnumBuilder.new()
	.$("Idx", "idx")
	.$(({ Idx }) => ["Uniq", `unique_${Idx}`])
	.$(({ Idx }) => ["MultiEntry", `multi_entry_${Idx}`])
	.$("PK", "pkey")
	.build();
export type IdxBuilderTypeEnum = typeof IdxBuilderTypeEnum.$.infer.values;

const { Idx, MultiEntry, PK, Uniq } = IdxBuilderTypeEnum;

interface SharedIdxBuilderResult<
	TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
> {
	readonly columnLikes: TColumnLikes;
	readonly type: IdxBuilderTypeEnum;
}

interface HasName<TIdxName extends string = string> {
	/** Whether or not the name was auto-generated */
	readonly didAutoName?: true;
	readonly name: IdxName<TIdxName>;
}

export interface RegularIdxBuilderResult<
	TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
	TIdxName extends string = string,
> extends SharedIdxBuilderResult<TColumnLikes>,
		HasName<TIdxName> {
	readonly type: typeof IdxBuilderTypeEnum.Idx;
}

export interface UniqueIdxBuilderResult<
	TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
	TIdxName extends string = string,
> extends SharedIdxBuilderResult<TColumnLikes>,
		HasName<TIdxName> {
	readonly type: typeof IdxBuilderTypeEnum.Uniq;
}

export interface MultiEntryIdxBuilderResult<
	TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
	TIdxName extends string = string,
	TIsUnique extends boolean = boolean,
> extends SharedIdxBuilderResult<TColumnLikes>,
		HasName<TIdxName> {
	readonly isUnique?: TIsUnique;
	readonly type: typeof IdxBuilderTypeEnum.MultiEntry;
}

export interface PrimaryKeyBuilderResult<
	TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
> extends SharedIdxBuilderResult<TColumnLikes> {
	readonly type: typeof IdxBuilderTypeEnum.PK;
}

export type SecondaryKeyBuilderResult =
	| RegularIdxBuilderResult
	| UniqueIdxBuilderResult
	| MultiEntryIdxBuilderResult;

export interface SecondaryKeyRecord {
	readonly [idxName: string]: SecondaryKeyBuilderResult;
}
export type AnyIdxBuilderResult =
	| PrimaryKeyBuilderResult
	| SecondaryKeyBuilderResult;

export type NonMultiEntryIndex =
	| PrimaryKeyBuilderResult
	| RegularIdxBuilderResult
	| UniqueIdxBuilderResult;

/** The index is undoubtedly unique, esepcailly in a more conventional RBDMS */
export type AnyConventionallyUniqueIndex =
	| PrimaryKeyBuilderResult
	| UniqueIdxBuilderResult;

/** The index has a chance to be unique, even if it can be created non-uniquely */
export type AnyPossiblyUniqueIndex =
	| AnyConventionallyUniqueIndex
	| MultiEntryIdxBuilderResult;

export type GetBuiltIdxType<TIndexBuilder extends IdxBuilder> = ReturnType<
	TIndexBuilder["~build"]
>;

export type IdxBuilderCallback<
	TColumns extends Readonly<TableColumnRecord> = Readonly<TableColumnRecord>,
	TIndexBuilders extends AtLeastOne<IdxBuilder> = AtLeastOne<IdxBuilder>,
> = (
	columns: TColumns,
	builders: typeof IDX_BUILDER_INITIALIZERS,
) => TIndexBuilders;

const assertColumnLikesExist = (
	columnLikes: AtLeastOneColumnLike | undefined,
): AtLeastOneColumnLike => {
	if (!columnLikes)
		throw createInvalidSchemaError(
			"No column-likes assigned to index. Did you forget to call '.on()'?",
		);

	return columnLikes;
};

type GetFullKeyPathFromColumnLike<TColumnLike extends ColumnLike> =
	`${GetColumnFromColumnLike<TColumnLike>["name"]}${TColumnLike extends ColumnWithKeyPath ? `.${TColumnLike["keyPath"]}` : ""}`;

type ReduceColumnLikesToCombinedFullKeyPath<
	TColumnLikes extends ReadonlyArray<ColumnLike>,
	TAccumulator extends string = "",
> = TColumnLikes extends readonly [
	infer RFirstColumnLike extends ColumnLike,
	...infer ROtherColumnLikes extends ReadonlyArray<ColumnLike>,
]
	? ReduceColumnLikesToCombinedFullKeyPath<
			ROtherColumnLikes,
			`${TAccumulator}_${GetFullKeyPathFromColumnLike<RFirstColumnLike>}`
		>
	: TAccumulator;

type GetAutoGeneratedIndexPrefix<TColumnLikes extends AtLeastOneColumnLike> =
	`${GetColumnFromColumnLike<TColumnLikes[0]>["table"]["name"]}${ReduceColumnLikesToCombinedFullKeyPath<TColumnLikes>}`;

type GetAutoGeneratedIndexName<
	TColumnLikes extends AtLeastOneColumnLike,
	TIndexType extends string,
> = `${GetAutoGeneratedIndexPrefix<TColumnLikes>}_${TIndexType}`;

const getAutoGeneratedIndexNamePrefix = (columnLikes: AtLeastOneColumnLike) => {
	return `${getColumnFromColumnLike(columnLikes[0]).table.name}_${columnLikes
		.map(getFullKeyPathFromColumnLike)
		.join("_")}` as const;
};

/**
 * Valid column-likes are indexable, not computed and have no duplicates
 */
const assertColumnLikesAreValid = (
	columnLikes: Iterable<ColumnLike>,
	/** Extra callback for validation */
	cb?: (columnLike: ColumnLike) => void,
): void => {
	const seenColumnLikes: ColumnLike[] = [];

	for (const columnLike of columnLikes) {
		cb?.(columnLike);

		if (!isColumnLikeIndexable(columnLike))
			throw createInvalidSchemaError(
				`Column-like '${getColumnFromColumnLike(columnLike).name}' is not indexable`,
			);

		const column = getColumnFromColumnLike(columnLike);

		if (column["~cfg"].computation)
			throw createInvalidSchemaError(
				`Column '${column.name}' is computed and cannot be an index of any sort`,
			);

		for (const seenColumnLike of seenColumnLikes) {
			if (areColumnLikesEqual(seenColumnLike, columnLike))
				throw createInvalidSchemaError(
					`Duplicate column-like '${column.name}' found`,
				);
		}

		seenColumnLikes.push(columnLike);
	}
};

export abstract class IdxBuilder {
	protected columnLikes_: AtLeastOneColumnLike | undefined;

	protected name_: string | undefined;

	constructor(name?: string) {
		this.name_ = name;
	}

	/** Declares the column-likes covered by this index.
	 *
	 * A single column-like declares a simple index, while two or more declare a composite index.
	 */
	abstract on(...columnLikes: AtLeastOneColumnLike): IdxBuilder;

	/** @internal */
	abstract "~build"(): AnyIdxBuilderResult;
}

type NonIndexableColumnLikeErrorMessage<
	TColumnLikes extends ColumnLikeArray,
	// Cached aliases
	TColumnLikeNameUnion extends string = GetColumnFromColumnLike<
		TColumnLikes[number]
	>["name"],
> = TColumnLikes["length"] extends 1
	? CreateDrizzlidbErrorMessage<`Column '${TColumnLikeNameUnion}' is not indexable.`>
	: CreateDrizzlidbErrorMessage<`Columns '${JoinUnion<TColumnLikeNameUnion>}' are not indexable.`>;

type ExtractNonIndexableColumnLikes<TColumnLikes extends ColumnLikeArray> =
	TColumnLikes extends readonly [
		infer RFirstColumnLike extends ColumnLike,
		...infer ROtherColumnLikes extends ColumnLikeArray,
	]
		? IsColumnLikeIndexable<RFirstColumnLike> extends false
			? readonly [
					RFirstColumnLike,
					...ExtractNonIndexableColumnLikes<ROtherColumnLikes>,
				]
			: ExtractNonIndexableColumnLikes<ROtherColumnLikes>
		: readonly [];

class RegularIdxBuilder<
	const TIdxName extends string,
	const TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
> extends IdxBuilder {
	on<
		const TNewColumnLikes extends AtLeastOneColumnLike,
		// Cached aliases
		const TNonIndexableColumnLikes extends
			ColumnLikeArray = ExtractNonIndexableColumnLikes<TNewColumnLikes>,
	>(
		this: TNonIndexableColumnLikes["length"] extends 0
			? this
			: NonIndexableColumnLikeErrorMessage<TNonIndexableColumnLikes>,
		...columnLikes: TNewColumnLikes
	): RegularIdxBuilder<TIdxName, TNewColumnLikes> {
		assertColumnLikesAreValid(columnLikes);

		const self = this as this;

		self.columnLikes_ = columnLikes;

		return self as never;
	}

	"~build"(): RegularIdxBuilderResult<
		TColumnLikes,
		IsNever<TIdxName> extends true
			? GetAutoGeneratedIndexName<TColumnLikes, typeof Idx>
			: TIdxName
	> {
		const columnLikes = assertColumnLikesExist(this.columnLikes_);

		const result: Writable<RegularIdxBuilderResult> = {
			columnLikes: columnLikes,
			name: (this.name_ ??
				`${getAutoGeneratedIndexNamePrefix(columnLikes)}_${Idx}`) as IdxName,
			type: Idx,
		};

		if (!isNotUndefined(this.name_)) result.didAutoName = true;

		return result as never;
	}
}

class UniqueIdxBuilder<
	const TIdxName extends string,
	const TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
> extends IdxBuilder {
	on<
		const TNewColumnLikes extends AtLeastOneColumnLike,
		// Cached aliases
		const TNonIndexableColumnLikes extends
			ColumnLikeArray = ExtractNonIndexableColumnLikes<TNewColumnLikes>,
	>(
		this: TNonIndexableColumnLikes["length"] extends 0
			? this
			: NonIndexableColumnLikeErrorMessage<TNonIndexableColumnLikes>,
		...columnLikes: TNewColumnLikes
	): UniqueIdxBuilder<TIdxName, TNewColumnLikes> {
		assertColumnLikesAreValid(columnLikes);

		const self = this as this;

		self.columnLikes_ = columnLikes;

		return this as never;
	}

	override "~build"(): UniqueIdxBuilderResult<
		TColumnLikes,
		IsNever<TIdxName> extends true
			? GetAutoGeneratedIndexName<TColumnLikes, typeof Uniq>
			: TIdxName
	> {
		const columnLikes = assertColumnLikesExist(this.columnLikes_);

		const result: Writable<UniqueIdxBuilderResult> = {
			columnLikes: columnLikes,
			name: (this.name_ ??
				`${getAutoGeneratedIndexNamePrefix(columnLikes)}_${Uniq}`) as IdxName,
			type: Uniq,
		};

		if (!isNotUndefined(this.name_)) result.didAutoName = true;

		return result as never;
	}
}

type OneArrayColumn = readonly [ArrayColumn];

const MULTI_ENTRY_UNIQUE_AUTO_NAME_SUFFIX = `unique_${MultiEntry}` as const;

class MultiEntryIdxBuilder<
	const TIdxName extends string,
	const TColumnLikes extends OneArrayColumn = OneArrayColumn,
	const TIsUnique extends boolean = false,
> extends IdxBuilder {
	protected override columnLikes_: OneArrayColumn | undefined;
	private isUnique_ = false;

	on<
		const TNewColumn extends ArrayColumn,
		// Cached aliases
		const TNonIndexableColumnLikes extends
			ColumnLikeArray = ExtractNonIndexableColumnLikes<readonly [TNewColumn]>,
	>(
		this: TNonIndexableColumnLikes["length"] extends 0
			? this
			: NonIndexableColumnLikeErrorMessage<TNonIndexableColumnLikes>,
		column: TNewColumn,
	): MultiEntryIdxBuilder<TIdxName, readonly [TNewColumn], TIsUnique> {
		const self = this as this;
		const columns = [column] as const;

		assertColumnLikesAreValid(columns);

		self.columnLikes_ = columns;

		return this as never;
	}

	/** Enforce uniqueness for every array element in the column, regardless of the row they're sourced from, i.e., each element in an array column of any given row must be unique across all rows.
	 *
	 * Similar to the `multi-entry` + `unique` index in IndexedDB.
	 *
	 * NOTE: Duplicates *within a single row's array* are silently deduped by the underlying storage (per the IndexedDB multiEntry key semantics), and are NOT constraint violations — only the same element appearing across two different rows is rejected.
	 */
	unique(): MultiEntryIdxBuilder<TIdxName, TColumnLikes, true> {
		this.isUnique_ = true;

		return this as never;
	}

	override "~build"(): MultiEntryIdxBuilderResult<
		TColumnLikes,
		IsNever<TIdxName> extends true
			? GetAutoGeneratedIndexName<
					TColumnLikes,
					TIsUnique extends true
						? typeof MULTI_ENTRY_UNIQUE_AUTO_NAME_SUFFIX
						: typeof MultiEntry
				>
			: TIdxName,
		TIsUnique
	> {
		const columnLikes = assertColumnLikesExist(this.columnLikes_);

		const result: Writable<MultiEntryIdxBuilderResult> = {
			columnLikes: columnLikes,
			name: (this.name_ ??
				`${getAutoGeneratedIndexNamePrefix(columnLikes)}_${this.isUnique_ ? MULTI_ENTRY_UNIQUE_AUTO_NAME_SUFFIX : MultiEntry}`) as IdxName,
			type: MultiEntry,
		};

		if (!isNotUndefined(this.name_)) result.didAutoName = true;

		if (this.isUnique_) result.isUnique = true;

		return result as never;
	}
}

type ExtractPossibleSerialColumnFromColumnLikes<
	TColumnLikes extends ColumnLikeArray,
> = TColumnLikes extends readonly [
	infer RFirstColumnLike extends ColumnLike,
	...infer ROtherColumnLikes extends ColumnLikeArray,
]
	? RFirstColumnLike extends SerialColumn
		? RFirstColumnLike
		: ExtractPossibleSerialColumnFromColumnLikes<ROtherColumnLikes>
	: never;

type CompositeIndexSerialColumnErrorMessage<
	TSerialColumn extends SerialColumn,
> =
	CreateDrizzlidbErrorMessage<`Column '${TSerialColumn["name"]}' is a serial cannot exist in a composite primary key. It is solely meant for standalone use as an incrementing id.`>;

type ExtractNullableColumnsFromColumnLikes<
	TColumnLikes extends ColumnLikeArray,
> = TColumnLikes extends readonly [
	infer RFirstColumnLike extends ColumnLike,
	...infer ROtherColumnLikes extends ColumnLikeArray,
]
	? GetColumnFromColumnLike<RFirstColumnLike>["~state"]["isNullable"] extends true
		? readonly [
				RFirstColumnLike,
				...ExtractNullableColumnsFromColumnLikes<ROtherColumnLikes>,
			]
		: ExtractNullableColumnsFromColumnLikes<ROtherColumnLikes>
	: readonly [];

type NullableColumnErrorMessage<TNullableColumnLikes extends ColumnLikeArray> =
	TNullableColumnLikes["length"] extends 1
		? CreateDrizzlidbErrorMessage<`Column '${GetColumnFromColumnLike<TNullableColumnLikes[0]>["name"]}' is nullable and cannot be used as a primary key.`>
		: CreateDrizzlidbErrorMessage<`Columns '${JoinUnion<GetColumnFromColumnLike<TNullableColumnLikes[number]>["name"]>}' are nullable and cannot be used as part of a primary key.`>;

class PrimaryIdxBuilder<
	const TColumnLikes extends AtLeastOneColumnLike = AtLeastOneColumnLike,
> extends IdxBuilder {
	on<TSerialColumn extends SerialColumn>(
		serialColumn: TSerialColumn,
	): PrimaryIdxBuilder<readonly [TSerialColumn]>;
	on<
		const TNewColumnLikes extends AtLeastOneColumnLike,
		// Cached aliases
		const TPossibleSerialColumn extends
			SerialColumn = ExtractPossibleSerialColumnFromColumnLikes<TNewColumnLikes>,
		const TNonIndexableColumnLikes extends
			ColumnLikeArray = ExtractNonIndexableColumnLikes<TNewColumnLikes>,
		const TNullableColumnLikes extends
			ColumnLikeArray = ExtractNullableColumnsFromColumnLikes<TNewColumnLikes>,
	>(
		this: IsNever<TPossibleSerialColumn> extends true
			? TNonIndexableColumnLikes["length"] extends 0
				? TNullableColumnLikes["length"] extends 0
					? this
					: NullableColumnErrorMessage<TNullableColumnLikes>
				: NonIndexableColumnLikeErrorMessage<TNonIndexableColumnLikes>
			: CompositeIndexSerialColumnErrorMessage<TPossibleSerialColumn>,
		...columnLikes: TNewColumnLikes
	): PrimaryIdxBuilder<TNewColumnLikes>;
	on(...columnLikes: AtLeastOneColumnLike): PrimaryIdxBuilder {
		if (columnLikes[0] instanceof SerialColumn && columnLikes.length > 1)
			throw createInvalidSchemaError(
				`Composite primary keys cannot contain a serial column. It is meant for single autoincrementing id-like columns`,
			);

		assertColumnLikesAreValid(columnLikes, (columnLike) => {
			const column = getColumnFromColumnLike(columnLike);

			if (column["~cfg"].isNullable)
				throw createInvalidSchemaError(
					`Column '${column.name}' is nullable and cannot be a primary key`,
				);
		});

		this.columnLikes_ = columnLikes;

		return this;
	}

	override "~build"(): PrimaryKeyBuilderResult<TColumnLikes> {
		const columnLikes = assertColumnLikesExist(this.columnLikes_);

		const result: PrimaryKeyBuilderResult = {
			columnLikes: columnLikes,
			type: PK,
		};

		return result as never;
	}
}

const createRegularIdxBuilder = (<const TIdxName extends string = never>(
	idxName?: TIdxName,
): RegularIdxBuilder<TIdxName> =>
	new RegularIdxBuilder(idxName)) satisfies IdxBuilderInitializer;
const createUniqueIdxBuilder = (<const TIdxName extends string = never>(
	idxName?: TIdxName,
): UniqueIdxBuilder<TIdxName> =>
	new UniqueIdxBuilder(idxName)) satisfies IdxBuilderInitializer;
const createMultiEntryIdxBuilder = (<const TIdxName extends string = never>(
	idxName?: TIdxName,
): MultiEntryIdxBuilder<TIdxName> =>
	new MultiEntryIdxBuilder(idxName)) satisfies IdxBuilderInitializer;
const createPrimaryIdxBuilder = (() =>
	new PrimaryIdxBuilder()) satisfies IdxBuilderInitializer;

export const IDX_BUILDER_INITIALIZERS = {
	/**
	 * Creates a regular (non-unique) index builder.
	 *
	 * Use this for standard indexes that allow duplicate values.
	 */
	idx: createRegularIdxBuilder,

	/**
	 * Alias of `idx`.
	 *
	 * Creates a regular (non-unique) index builder.
	 */
	index: createRegularIdxBuilder,

	/**
	 * Creates a multi-entry index builder for array columns.
	 *
	 * This index type supports array columns and creates an index on each element of the array.
	 */
	multiEntry: createMultiEntryIdxBuilder,

	/**
	 * Creates a primary key index builder.
	 *
	 * The column(s) must not be nullable.
	 */
	pk: createPrimaryIdxBuilder,

	/**
	 * Alias of `pk`.
	 *
	 * Creates a primary key index builder.
	 */
	primaryKey: createPrimaryIdxBuilder,

	/**
	 * Creates a unique index builder.
	 *
	 * Ensures all values in the indexed column(s) are unique.
	 */
	uniq: createUniqueIdxBuilder,

	/**
	 * Alias of `uniq`.
	 *
	 * Creates a unique index builder.
	 */
	unique: createUniqueIdxBuilder,
} as const satisfies Record<string, IdxBuilderInitializer>;

export const isIndexConventionallyUnique = (
	index: AnyIdxBuilderResult,
): index is AnyConventionallyUniqueIndex =>
	index.type === IdxBuilderTypeEnum.PK ||
	index.type === IdxBuilderTypeEnum.Uniq;

export const isIndexPossiblyUnique = (
	index: AnyIdxBuilderResult,
): index is AnyPossiblyUniqueIndex =>
	isIndexConventionallyUnique(index) ||
	(index.type === IdxBuilderTypeEnum.MultiEntry && !!index.isUnique);
