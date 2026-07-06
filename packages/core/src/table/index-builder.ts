import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { ArrayColumn } from "../column/array";
import type { Column } from "../column/base";
import { createInvalidSchemaError } from "../shared/error";

type AtLeastOneColumn = [Column, ...Column[]];

type IdxBuilderInitializer = (idxName?: string) => IdxBuilder;

const IdxBuilderTypeEnum = MinimalEnumBuilder.new()
	.$("Idx", "idx")
	.$(({ Idx }) => ["Uniq", `unique_${Idx}`])
	.$(({ Idx }) => ["MultiEntry", `multi_entry_${Idx}`])
	.$("PK", "pkey")
	.build();

type IdxBuilderTypeEnum = typeof IdxBuilderTypeEnum.$.infer.values;

interface BuiltIdxData {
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
	"~build"(): BuiltIdxData {
		const type = this["~type"];
		const columns = this["~columns"];
		const firstColumn = columns[0];

		if (!firstColumn)
			throw createInvalidSchemaError(
				"No columns assigned to index. Did you forget to call '.on()'?",
			);

		const name =
			this["~name"] ??
			`${firstColumn.table.name}_${columns.map((column) => column.name).join("_")}_${type}_idx`;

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

export class PrimaryIdxBuilder extends RegularIdxBuilder {
	protected override readonly "~type" = IdxBuilderTypeEnum.PK;

	override on(...columns: AtLeastOneColumn): this {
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

export class AutoIncrementIdxBuilder extends PrimaryIdxBuilder {
	override "~columns": NumberColumn[] = [];

	override readonly "~type" = IdxBuilderTypeEnum.AutoPK;

	override on(column: NumberColumn): this {
		const {
			"~cfg": { defaultVal, isGenerated, updater },
			name,
		} = column;

		if (defaultVal || isGenerated || updater)
			throw createInvalidSchemaError(
				`Column '${name}' has ${isGenerated ? "a generator" : defaultVal ? "a default value" : "an updater"} that may conflict with auto-incrementing`,
			);

		super.on(column);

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
const createAutoIncrementIdxBuilder = ((idxName?: string) =>
	new AutoIncrementIdxBuilder(idxName)) satisfies IdxBuilderInitializer;

export const IDX_BUILDER_INITIALIZERS = {
	/**
	 * Creates an auto-incrementing primary key index builder.
	 *
	 * The column must be a number column without a default value, generator, or updater.
	 */
	autoIncrementPrimaryKey: createAutoIncrementIdxBuilder,

	/**
	 * Alias of `autoIncrementPrimaryKey`.
	 *
	 * Creates an auto-incrementing primary key index builder.
	 */
	autoPk: createAutoIncrementIdxBuilder,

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
