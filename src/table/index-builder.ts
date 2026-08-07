import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { Tagged } from "type-fest";
import type { ColumnLike } from "@/column/shared/column-like";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type { ArrayColumn } from "../column/array";
import {
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
	isColumnLikeIndexable,
} from "../column/base";
import { SerialColumn } from "../column/serial";
import { createInvalidSchemaError } from "../shared/error";
import type { TableColumnRecord } from "./shared/types/column";

export type IdxName = Tagged<string, "idx-name">;

type AtLeastOneColumnLike = readonly [ColumnLike, ...ColumnLike[]];

type IdxBuilderInitializer = (idxName?: string) => IdxBuilder;

export const IdxBuilderTypeEnum = MinimalEnumBuilder.new()
	.$("Idx", "idx")
	.$(({ Idx }) => ["Uniq", `unique_${Idx}`])
	.$(({ Idx }) => ["MultiEntry", `multi_entry_${Idx}`])
	.$("PK", "pkey")
	.build();

export type IdxBuilderTypeEnum = typeof IdxBuilderTypeEnum.$.infer.values;

interface SharedIdxBuilderResult {
	readonly columnLikes: AtLeastOneColumnLike;
	readonly type: IdxBuilderTypeEnum;
}

interface HasName {
	readonly name: IdxName;
}

interface RegularIdxBuilderResult extends SharedIdxBuilderResult, HasName {
	readonly type: typeof IdxBuilderTypeEnum.Idx;
}

interface UniqueIdxBuilderResult extends SharedIdxBuilderResult, HasName {
	readonly type: typeof IdxBuilderTypeEnum.Uniq;
}

interface MultiEntryIdxBuilderResult extends SharedIdxBuilderResult, HasName {
	readonly type: typeof IdxBuilderTypeEnum.MultiEntry;
}

export interface PrimaryKeyBuilderResult extends SharedIdxBuilderResult {
	readonly type: typeof IdxBuilderTypeEnum.PK;
}

export type SecondaryKeyBuilderResult =
	| RegularIdxBuilderResult
	| UniqueIdxBuilderResult
	| MultiEntryIdxBuilderResult;

export type AnyIdxBuilderResult =
	| PrimaryKeyBuilderResult
	| SecondaryKeyBuilderResult;

export type IdxBuilderCallback<
	TColumns extends Readonly<TableColumnRecord> = Readonly<TableColumnRecord>,
> = (
	columns: TColumns,
	builders: typeof IDX_BUILDER_INITIALIZERS,
) => readonly [IdxBuilder, ...IdxBuilder[]];

export abstract class IdxBuilder {
	protected abstract readonly "~type": IdxBuilderTypeEnum;

	protected "~columnLikes": ColumnLike[] = [];

	protected "~name": string | undefined;

	constructor(name?: string) {
		this["~name"] = name;
	}

	/** Declares the columns covered by this index.
	 *
	 * A single column declares a simple index, while tow or more declare a composite index.
	 */

	on(...columns: AtLeastOneColumnLike) {
		this["~columnLikes"].push(...columns);

		return this;
	}

	/** @internal */
	"~build"(): AnyIdxBuilderResult {
		const type = this["~type"];
		const _columnLikes = this["~columnLikes"];
		const firstColumnLike = _columnLikes[0];

		if (!firstColumnLike)
			throw createInvalidSchemaError(
				"No columns assigned to index. Did you forget to call '.on()'?",
			);

		const columnLikes = [firstColumnLike, ..._columnLikes.slice(1)] as const;

		if (type === IdxBuilderTypeEnum.PK) return { columnLikes, type };

		return {
			columnLikes,
			name: (this["~name"] ??
				`${getColumnFromColumnLike(firstColumnLike).table}_${columnLikes
					.map(getFullKeyPathFromColumnLike)
					.join("_")}_${type}`) as IdxName,
			type,
		};
	}
}

class RegularIdxBuilder extends IdxBuilder {
	protected readonly "~type": IdxBuilderTypeEnum = IdxBuilderTypeEnum.Idx;

	override on(...columnLikes: AtLeastOneColumnLike): this {
		for (const columnLike of columnLikes) {
			if (!isColumnLikeIndexable(columnLike))
				throw createInvalidSchemaError(
					`Column-like '${getColumnFromColumnLike(columnLike).name}' is not indexable.`,
				);

			const column = getColumnFromColumnLike(columnLike);

			if (column["~cfg"].computation)
				throw createInvalidSchemaError(
					`Column '${column.name}' is computed and cannot be an index of any sort`,
				);

			super.on(columnLike);
		}

		return this;
	}
}

class UniqueIdxBuilder extends RegularIdxBuilder {
	protected override readonly "~type" = IdxBuilderTypeEnum.Uniq;
}

class MultiEntryIdxBuilder extends RegularIdxBuilder {
	protected override "~columnLikes": ArrayColumn[] = [];

	protected override readonly "~type" = IdxBuilderTypeEnum.MultiEntry;

	override on(column: ArrayColumn): this {
		return super.on(column);
	}
}

type EnsureZeroSerialColumns<TColumns extends AtLeastOneColumnLike> = {
	[K in keyof TColumns]: TColumns[K] extends SerialColumn
		? CreateDrizzlidbErrorMessage<"A serial column cannot exist in a composite primary key. It is solely meant to be used, standalone, for an incrementing id.">
		: TColumns[K];
};

class PrimaryIdxBuilder extends RegularIdxBuilder {
	protected override readonly "~type" = IdxBuilderTypeEnum.PK;

	override on(serialColumn: SerialColumn): this;
	override on<TColumns extends AtLeastOneColumnLike>(
		...columnLikes: EnsureZeroSerialColumns<TColumns>
	): this;
	override on(...columnLikes: AtLeastOneColumnLike) {
		if (columnLikes[0] instanceof SerialColumn && columnLikes.length > 1)
			throw createInvalidSchemaError(
				`Composite primary keys cannot contain a serial column. It is meant for single autoincrementing id-like columns`,
			);

		for (const columnLike of columnLikes) {
			const column = getColumnFromColumnLike(columnLike);

			if (column["~cfg"].isNullable)
				throw createInvalidSchemaError(
					`Column '${column.name}' is nullable and cannot be a primary key`,
				);

			super.on(columnLike);
		}

		return this;
	}
}

const createRegularIdxBuilder = ((idxName?: string) =>
	new RegularIdxBuilder(idxName)) satisfies IdxBuilderInitializer;
const createUniqueIdxBuilder = ((idxName?: string) =>
	new UniqueIdxBuilder(idxName)) satisfies IdxBuilderInitializer;
const createMultiEntryIdxBuilder = ((idxName?: string) =>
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
