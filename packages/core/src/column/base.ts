/** biome-ignore-all lint/suspicious/noExplicitAny: <To accept any builder type> */

import { normalizeKeyPath } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Promisable, Tagged, Writable } from "type-fest";
import type { ColumnTypeEnum } from "../shared/column";
import { getRandomUuid, isNotUndefined } from "../shared/util";
import type { TableCompositeIdxObject } from "../table/composite-index-callback";
import type { Table } from "../table/table";
import type {
	ColumnHelper_InferInsertObjectType,
	ColumnHelper_InferSelectObjectType,
	ColumnHelper_InferUpdateObjectType,
} from "./shared/column-helpers";
import { ColumnComputedCallbackArgBuilder } from "./shared/computed";
import {
	ColumnIndexTypeEnum,
	type CompositeColumnIndexTypeEnum,
	type NonCompositeColumnIndexTypeEnum,
} from "./shared/enum";
import type {
	ColumnBuild_Brand,
	ColumnBuild_Computed,
	ColumnBuild_Default,
	ColumnBuild_Nullable,
	ColumnBuild_PrimaryIdx,
	ColumnBuild_Readonly,
	ColumnBuild_RegularIdx,
	ColumnBuild_UniqueIdx,
	ColumnBuild_Update,
} from "./shared/types/column-build";
import type {
	ColumnConfig_BaseColumnBuilder,
	ColumnConfigIdxData,
} from "./shared/types/column-config";
import type { ColumnProps_IndexBuilder } from "./shared/types/column-props";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

export const DEFAULT_COLUMN_BUILDER_CONFIG =
	{} as const satisfies ColumnConfig_BaseColumnBuilder;

export const DUPLICATED_CHAINER_ERROR_TEXT = "🚨 Can't call it twice either.";

// TODO: add a type-level error for custom column builders with data types not directly supported by structclone and wothout a propert transform
/** Do not add private or protected properties to this or it's sub classes since it messes up with inference.
 *
 * @internal
 *
 */
export abstract class BaseColumnBuilder<
	const TGenerics extends
		ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> {
	/** @internal */
	readonly "~ctor" = this.constructor as {
		new <const TGenerics extends ColumnShape_BaseColumnState>(
			config?: ColumnConfig_BaseColumnBuilder<TGenerics>,
		): any;
	};

	/** Keep this as a one-level flat object.
	 *
	 * @internal
	 */
	readonly "~cfg": ColumnConfig_BaseColumnBuilder<TGenerics>;

	/** Randomly generated string used for creating default index names.
	 *
	 * @internal
	 */
	readonly "~rand": string;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly "~state": TGenerics;

	abstract readonly "~type": ColumnTypeEnum;

	constructor(
		config: ColumnConfig_BaseColumnBuilder = BaseColumnBuilder["~clone"](
			DEFAULT_COLUMN_BUILDER_CONFIG,
		),
	) {
		this["~rand"] = getRandomUuid();
		this["~cfg"] = config;
	}

	/** Returns a new deep copy of the configuration (doesn't deep copy functions tho)
	 *
	 * @internal
	 */
	static "~clone"<T>(value: T): Writable<T> {
		if (
			typeof value !== "object" ||
			value === null ||
			typeof value === "function"
		) {
			return value as never;
		}

		if (Array.isArray(value)) {
			return value.map(BaseColumnBuilder["~clone"]) as never;
		}

		if (value instanceof Map) {
			const map = new Map();

			for (const [k, v] of map) {
				map.set(BaseColumnBuilder["~clone"](k), BaseColumnBuilder["~clone"](v));
			}

			return map as never;
		}

		const out: T = {} as never;

		for (const key in value) {
			//@ts-expect-error Inference limitation
			out[key] = BaseColumnBuilder["~clone"]((value as never)[key]);
		}

		return out as never;
	}

	/** Brand the columns type for better uniqueness.
	 *
	 * Runtime-only.
	 */
	brand<const TBrand extends string, TSelf extends BaseColumnBuilder>(
		this: TSelf,
		_brand: TBrand,
	): ColumnBuild_Brand<TSelf, TBrand> {
		return this as never;
	}

	/** Creates a "fake" column computed from columns of the same table.
	 *
	 * The column will be removed from it's `insert` and `update` types entirely, and cannot be nullable.
	 *
	 * Implictly makes the column readonly.
	 *
	 * NOTE: Overrides `.nullable()`, `.default({ value })`, `.update({ value })`, `.readonly({})`. Only use the reference to the table that owns this.
	 *
	 * NOTE: DO NOT USE COLUMNS FROM OTHER TABLES, LEST UNDEFINED BEHAVIOUR OCCUR
	 *
	 */
	computed<TSelf extends BaseColumnBuilder>(
		this: TSelf,
		arg: (
			builder: ColumnComputedCallbackArgBuilder<
				NonNullable<TSelf["~state"]["selectSurface"]["valueType"]>
			>,
		) => void,
	): ColumnBuild_Computed<TSelf> {
		const { computation } = this["~cfg"];

		if (isNotUndefined(computation))
			this["~throw"]("Builder already has a computation");

		// To combat ts issues, we obtain the computation from the internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const fn = () => {
			const builder = new ColumnComputedCallbackArgBuilder<
				NonNullable<TSelf["~state"]["selectSurface"]["valueType"]>
			>();

			arg(builder);

			return ColumnComputedCallbackArgBuilder.build(builder);
		};

		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.computation = fn;
		clonedConfig.defaultVal = undefined;
		clonedConfig.isReadonly = true;
		clonedConfig.updater = undefined;

		return this["~fact"](clonedConfig);
	}

	/** Set a default value or a callback that produces a value for the cell for `insert`s that don't provide a value.
	 *
	 * Differs from `.update()` in the sense that it is only applied on `insert`s to the relevant column, assuming a value wasn't explictly provided by the input.
	 *
	 * The column will be optional in it's `insert` type.
	 *
	 * NOTE: Is overidden by `.computed({ compute })`.
	 */
	default<TSelf extends BaseColumnBuilder>(
		this: TSelf,
		value: ColumnConfig_BaseColumnBuilder<TSelf["~state"]>["defaultVal"],
	): ColumnBuild_Default<TSelf> {
		const { computation, defaultVal } = this["~cfg"];

		if (isNotUndefined(computation))
			this["~throw"]("Cannot set a default for columns with computations");

		if (isNotUndefined(defaultVal))
			this["~throw"]("Builder already has a default");

		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.defaultVal = value;
		clonedConfig.isNullable = false;

		return this["~fact"](clonedConfig);
	}

	/** Creates an index for this column for fast querying.
	 *
	 * NOTE: Is overridden by `.unique()`, `.primary({})`.
	 *
	 * @param name index name
	 */
	index<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: ColumnProps_IndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>
	): ColumnBuild_RegularIdx<TSelf> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	/** Explicitly denotes that the column is nullable.
	 *
	 * The column will be optional in it's `insert` type.
	 *
	 * NOTE: Is overridden by `.default({ value })`, `.update({ value })`, `.computed({ compute })`, `.readonly({})`, `.primary({})`.
	 */
	nullable<TSelf extends BaseColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Nullable<TSelf> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		const { isNullable } = clonedConfig;

		if (isNullable) this["~throw"]("Builder is already nullable");

		if (this["~getIdxType"](ColumnIndexTypeEnum.Primary))
			this["~throw"]("Primary key builders cannot be nullable");

		clonedConfig.isNullable = true;

		return this["~fact"](clonedConfig);
	}

	/** Denotes that this column should be the primary key of a table.
	 *
	 * Implictly creates a unique index for this column.
	 *
	 * NOTE: Overrides `.index({})`, `.nullable()`.
	 *
	 * @param name primary key index name
	 */
	primary<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: ColumnProps_IndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>
	): ColumnBuild_PrimaryIdx<TSelf, TIdxName> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		if (this["~getIdxType"](ColumnIndexTypeEnum.Primary))
			this["~throw"]("Builder is already a primary key");

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;
		clonedConfig.isNullable = false;

		return this["~fact"](clonedConfig);
	}

	/** Prevents modifications to this column after `insert`s.
	 *
	 * The column will be removed entirely from its `insert` and `update` types.
	 *
	 * NOTE: Overrides `.nullable()`, `.update({ value })`.
	 */
	readonly<TSelf extends BaseColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Readonly<TSelf> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		if (clonedConfig.isReadonly) this["~throw"]("Builder is already readonly");

		clonedConfig.isNullable = false;
		clonedConfig.isReadonly = true;
		clonedConfig.updater = undefined;

		return this["~fact"](clonedConfig);
	}

	/** `Update`s the cell when the row is updated without providing a respective value.
	 *
	 * Differs from `.default()` in the sense that it is only applied on `update`s to the relevant column, assuming a value wasn't explictly provided by the input.
	 *
	 * The column will be optional in it's `insert` type.
	 *
	 * NOTE: Overrides `.nullable()`. Is overridden by `.computed({ compute })`, `.readonly({})`.
	 */
	update<TSelf extends BaseColumnBuilder>(
		this: TSelf,
		value: ColumnConfig_BaseColumnBuilder<TSelf["~state"]>["updater"],
	): ColumnBuild_Update<TSelf> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		if (clonedConfig.isReadonly)
			this["~throw"]("Cannot add updater to readonly builder");

		if (clonedConfig.computation)
			this["~throw"]("Cannot add updater when a computation exists");

		if (clonedConfig.updater)
			this["~throw"]("Cannot add updater when one already exists");

		clonedConfig.isNullable = false;
		clonedConfig.updater = value;

		return this["~fact"](clonedConfig);
	}

	/** Enforces that values in this column must be unique.
	 *
	 * Implictly creates an index for this column.
	 *
	 * NOTE: Overrides `.index()`.
	 *
	 * @param name unique index name
	 */
	unique<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: ColumnProps_IndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>
	): ColumnBuild_UniqueIdx<TSelf, TIdxName> {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	/** Validates inputs during inserts and updates.
	 *
	 * @param fns validator functions. Returns true if successful, false if unsuccessful, or a string for a custom error message
	 */
	validate<TSelf extends BaseColumnBuilder>(
		this: TSelf,
		...fns: Array<
			(
				val: TSelf["~state"]["insertSurface"]["valueType"],
			) => Promisable<boolean | string>
		>
	): TSelf {
		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.validator = (clonedConfig.validator ?? []).concat(fns);

		return this["~fact"](clonedConfig);
	}

	/** Uses the given table reference to intializ
	 *
	 * @param tableRef Reference to the table instance needed to build the column
	 * @param key Prop name of the column from the table
	 *
	 * @internal
	 */
	abstract "~build"(
		table: Table,
		key: string,
	): // If `string` extends name, it means it wasn't directly supplied / the actual name isn't important for the context so we fall back to the one from the key
	BaseColumn;

	/** Reusable helper for returning a new immutable class instance
	 *
	 * @internal
	 */
	"~fact"(newConfig: ColumnConfig_BaseColumnBuilder) {
		return new this["~ctor"](newConfig);
	}

	/** @internal */
	"~throw"(err: string) {
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: err,
		});
	}

	/** @internal */
	"~getIdxType"(
		idxType: NonCompositeColumnIndexTypeEnum,
	): ColumnConfigIdxData | undefined {
		return this["~cfg"].idxs?.find((idx) => idx.type === idxType);
	}

	/** @internal */
	"~normalizeIdxArgs"(
		idxArgs: ColumnProps_IndexBuilder,
		type: NonCompositeColumnIndexTypeEnum,
	): ColumnConfigIdxData[] {
		// `idxArgs` can be empty since it comes from rest params. In such case, default to a single regular/primary/unique index
		const resolvedArgs: ColumnProps_IndexBuilder = idxArgs.length
			? idxArgs
			: [{ path: undefined as never }];

		return resolvedArgs.map(({ path, name }) => {
			const normalizedPath = path ? normalizeKeyPath(path) : undefined;
			const normalizedName =
				name ??
				`${this["~rand"]}${normalizedPath ? `_${normalizedPath}` : ""}${type === ColumnIndexTypeEnum.Primary ? "_primary" : type === ColumnIndexTypeEnum.Unique ? "_unique" : "_regular"}_idx`;

			const existingIdxData = this["~cfg"].idxs?.find(
				(idx) => idx.path === normalizedPath,
			);

			if (isNotUndefined(existingIdxData))
				this["~throw"](
					`An index named '${normalizedName}' with path '${normalizedPath}' already exists and cannot be replaced`,
				);

			return {
				name: normalizedName,
				path: normalizedPath,
				type: type,
			};
		});
	}
}

export type ColumnId = Tagged<string, "column-id">;

type CompositeIdxData = Omit<TableCompositeIdxObject, "type">;

type ColumnIndexType =
	| {
			type: NonCompositeColumnIndexTypeEnum;
			name: string;
			path?: string;
	  }
	| {
			type: CompositeColumnIndexTypeEnum;
			idxs: ReadonlyArray<CompositeIdxData>;
	  };

/** Finalized column state
 *
 * @internal
 */
export abstract class BaseColumn<
	TName extends string = string,
	TGenerics extends ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> {
	readonly id: ColumnId;

	/** @internal */
	abstract "~type": ColumnTypeEnum;

	declare $infer: {
		insert: ColumnHelper_InferInsertObjectType<BaseColumn<TName, TGenerics>>;
		select: ColumnHelper_InferSelectObjectType<BaseColumn<TName, TGenerics>>;
		update: ColumnHelper_InferUpdateObjectType<BaseColumn<TName, TGenerics>>;
	};

	/** @internal */
	declare "~state": TGenerics;

	/** @internal */
	"~cfg": ColumnConfig_BaseColumnBuilder<TGenerics>;

	constructor(
		readonly table: Table,
		readonly name: TName,
		config: ColumnConfig_BaseColumnBuilder<TGenerics>,
	) {
		this["~cfg"] = config;
		this.id = `table:[${this.table.name}]_column:[${this.name}]` as ColumnId;
	}

	/**
	 * Returns all the indexes a specific column has.
	 *
	 * In most cases there'd only be a single entry
	 *
	 * @param path Optional path for object-based data like `File`
	 *
	 * @internal
	 */
	"~getIdxTypes"(path?: string): ReadonlyArray<ColumnIndexType> {
		const idxTypes: ColumnIndexType[] = [];

		const { idxs } = this["~cfg"];

		if (idxs) {
			const matchingIdxEntry = idxs.find((idx) => idx.path === path);

			if (matchingIdxEntry) {
				switch (matchingIdxEntry.type) {
					case ColumnIndexTypeEnum.Index:
					case ColumnIndexTypeEnum.Primary:
					case ColumnIndexTypeEnum.Unique:
					case ColumnIndexTypeEnum.MultiEntry:
						idxTypes.push(matchingIdxEntry);
						break;
					default:
						throw DrizzlidbError.fromNever(matchingIdxEntry.type);
				}
			}
		}

		// Check for composites
		const compositeIdxs = this.table["~compositeIdxMap"].get(this.id);

		if (compositeIdxs?.length) {
			const primaryIdxData: CompositeIdxData[] = [],
				uniqueIdxData: CompositeIdxData[] = [],
				regularIdxData: CompositeIdxData[] = [];

			for (const idx of compositeIdxs) {
				switch (idx.type) {
					case ColumnIndexTypeEnum.CompositePrimary:
						primaryIdxData.push(idx);
						break;
					case ColumnIndexTypeEnum.CompositeUnique:
						uniqueIdxData.push(idx);
						break;
					case ColumnIndexTypeEnum.CompositeIndex:
						regularIdxData.push(idx);
						break;
					default:
						throw DrizzlidbError.fromNever(idx.type);
				}
			}

			if (primaryIdxData.length)
				idxTypes.push({
					idxs: primaryIdxData,
					type: ColumnIndexTypeEnum.CompositePrimary,
				});

			if (uniqueIdxData.length)
				idxTypes.push({
					idxs: uniqueIdxData,
					type: ColumnIndexTypeEnum.CompositeUnique,
				});

			if (regularIdxData.length)
				idxTypes.push({
					idxs: regularIdxData,
					type: ColumnIndexTypeEnum.CompositeIndex,
				});
		}

		return idxTypes;
	}

	/**
	 * Returns the single best index usable for directly querying this column,
	 * or `undefined` if no such index exists (the caller must fall back to a full scan).
	 *
	 * Selection priority:
	 *   1. A non-composite index on the matching path (`Primary` / `Unique` / `Index` / `MultiEntry`)
	 *   2. A composite (any type) where this column is the **leftmost** member,
	 *      i.e. `idx.columns[0]?.column.id === this.id`
	 *      (`CompositePrimary` / `CompositeUnique` / `CompositeIndex`).
	 *      The first qualifying composite wins.
	 *
	 * @param path Optional path for object-based data like `File`
	 *
	 * @internal
	 */
	"~getQueryableIdx"(path?: string): ColumnIndexType | undefined {
		// `~getIdxTypes()` implicity sorts composites last
		for (const entry of this["~getIdxTypes"](path)) {
			switch (entry.type) {
				case ColumnIndexTypeEnum.Index:
				case ColumnIndexTypeEnum.Primary:
				case ColumnIndexTypeEnum.Unique:
				case ColumnIndexTypeEnum.MultiEntry:
					return entry;
				case ColumnIndexTypeEnum.CompositePrimary:
				case ColumnIndexTypeEnum.CompositeUnique:
				case ColumnIndexTypeEnum.CompositeIndex: {
					const leftmost = entry.idxs.find(
						(idx) => idx.columns[0]?.column.id === this.id,
					);
					if (leftmost) return { idxs: [leftmost], type: entry.type };
					break;
				}
				default:
					throw DrizzlidbError.fromNever(entry);
			}
		}
	}

	/** @internal */
	"~hasIdxType"(idxType: NonCompositeColumnIndexTypeEnum): boolean {
		return !!this["~cfg"].idxs?.some((idx) => idx.type === idxType);
	}
}
