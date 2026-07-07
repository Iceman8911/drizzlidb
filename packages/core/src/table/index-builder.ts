import type { CreateDrizzlidbErrorMessage } from "@repo/error";
import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { ArrayColumn } from "../column/array";
import type { Column } from "../column/base";
import { SerialColumn } from "../column/serial";
import { createInvalidSchemaError } from "../shared/error";

type AtLeastOneColumn = [Column, ...Column[]];

type IdxBuilderInitializer = (idxName?: string) => IdxBuilder;

export const IdxBuilderTypeEnum = MinimalEnumBuilder.new()
	.$("Idx", "idx")
	.$(({ Idx }) => ["Uniq", `unique_${Idx}`])
	.$(({ Idx }) => ["MultiEntry", `multi_entry_${Idx}`])
	.$("PK", "pkey")
	.build();

export type IdxBuilderTypeEnum = typeof IdxBuilderTypeEnum.$.infer.values;

export interface IdxBuilderResult {
	readonly columns: AtLeastOneColumn;
	readonly name: string;
	readonly type: IdxBuilderTypeEnum;
}

export abstract class IdxBuilder {
	protected abstract readonly "~type": IdxBuilderTypeEnum;

	protected "~columns": Column[] = [];

	protected "~name": string | undefined;

	constructor(name?: string) {
		this["~name"] = name;
	}

	/** Declares the columns covered by this index.
	 *
	 * A single column declares a simple index, while tow or more declare a composite index.
	 */

	on(...columns: AtLeastOneColumn) {
		this["~columns"].push(...columns);

		return this;
	}

	/** @internal */
	"~build"(): IdxBuilderResult {
		const type = this["~type"];
		const columns = this["~columns"];
		const firstColumn = columns[0];

		if (!firstColumn)
			throw createInvalidSchemaError(
				"No columns assigned to index. Did you forget to call '.on()'?",
			);

		const name =
			this["~name"] ??
			`${firstColumn.table}_${columns.map((column) => column.name).join("_")}_${type}_idx`;

		return {
			columns: [firstColumn, ...columns.slice(1)],
			name,
			type,
		};
	}
}

export class RegularIdxBuilder extends IdxBuilder {
	protected readonly "~type": IdxBuilderTypeEnum = IdxBuilderTypeEnum.Idx;

	override on(...columns: AtLeastOneColumn): this {
		for (const column of columns) {
			if (column["~cfg"].computation)
				throw createInvalidSchemaError(
					`Column '${column.name}' is computed and cannot be an index of any sort`,
				);

			super.on(column);
		}

		return this;
	}
}

export class UniqueIdxBuilder extends RegularIdxBuilder {
	protected override readonly "~type" = IdxBuilderTypeEnum.Uniq;
}

export class MultiEntryIdxBuilder extends RegularIdxBuilder {
	protected override "~columns": ArrayColumn[] = [];

	protected override readonly "~type" = IdxBuilderTypeEnum.MultiEntry;

	override on(column: ArrayColumn): this {
		return super.on(column);
	}
}

type EnsureZeroSerialColumns<TColumns extends AtLeastOneColumn> = {
	[K in keyof TColumns]: TColumns[K] extends SerialColumn
		? CreateDrizzlidbErrorMessage<"A serial column cannot exist in a composite primary key. It is solely meant to be used, standalone, for an incrementing id.">
		: TColumns[K];
};

export class PrimaryIdxBuilder extends RegularIdxBuilder {
	protected override readonly "~type" = IdxBuilderTypeEnum.PK;

	override on(serialColumn: SerialColumn): this;
	override on<TColumns extends AtLeastOneColumn>(
		...columns: EnsureZeroSerialColumns<TColumns>
	): this;
	override on(...columns: AtLeastOneColumn) {
		if (columns[0] instanceof SerialColumn && columns.length > 1)
			throw createInvalidSchemaError(
				`Composite primary keys cannot contain a serial column. It is meant for single autoincrementing id-like columns`,
			);

		for (const column of columns) {
			if (column["~cfg"].isNullable)
				throw createInvalidSchemaError(
					`Column '${column.name}' is nullable and cannot be a primary key`,
				);

			super.on(column);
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
const createPrimaryIdxBuilder = ((idxName?: string) =>
	new PrimaryIdxBuilder(idxName)) satisfies IdxBuilderInitializer;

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
