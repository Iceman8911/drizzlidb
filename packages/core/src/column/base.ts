/** biome-ignore-all lint/suspicious/noExplicitAny: <To accept any builder type> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Promisable, Tagged } from "type-fest";
import type { ColumnTypeEnum } from "../shared/column";
import {
	clone,
	getRandomUuid,
	isNotUndefined,
	normalizeOptionalArray,
} from "../shared/util";
import type { TableCompositeIdxObject } from "../table/composite-index-callback";
import type { Table } from "../table/table";
import { ArrayColumn } from "./array";
import type {
	ColumnHelper_InferInsertObjectType,
	ColumnHelper_InferSelectObjectType,
	ColumnHelper_InferUpdateObjectType,
} from "./shared/column-helpers";
import { ColumnComputedCallbackArgBuilder } from "./shared/computed";
import { ColumnIndexTypeEnum } from "./shared/enum";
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
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type {
	ColumnCanBe_Computed,
	ColumnCanBe_Default,
	ColumnCanBe_Nullable,
	ColumnCanBe_PrimaryIndex,
	ColumnCanBe_Readonly,
	ColumnCanBe_RegularIndex,
	ColumnCanBe_UniqueIndex,
	ColumnCanBe_Update,
} from "./shared/types/column-guards";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type {
	ColumnProps_IndexBuilder,
	ColumnProps_PrimaryIndexBuilder,
} from "./shared/types/column-props";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_BaseColumnStatePatch,
} from "./shared/types/column-shape";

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
	readonly ["~ctor"] = this.constructor as {
		new <const TGenerics extends ColumnShape_BaseColumnState>(
			config?: ColumnConfig_BaseColumnBuilder<TGenerics>,
		): any;
	};

	/** Keep this as a one-level flat object.
	 *
	 * @internal
	 */
	readonly ["~cfg"]: ColumnConfig_BaseColumnBuilder<TGenerics>;

	/** Error messages.
	 *
	 * @internal
	 */
	readonly ["~err"] = {
		computed: `${DUPLICATED_CHAINER_ERROR_TEXT}`,
		default: `🚨 Cannot set \`.default({ value })\` on a \`.computed({ compute })\` column. ${DUPLICATED_CHAINER_ERROR_TEXT}`,
		index:
			`🚨 An index of some kind already exists. Try removing any \`.primary({})\` or \`.unique()\`. ${DUPLICATED_CHAINER_ERROR_TEXT}` as const,
		nullable: `🚨 Cannot enforce \`.nullable()\` when \`.unique()\` or \`.primary({})\` is present. ${DUPLICATED_CHAINER_ERROR_TEXT}`,
		primary: `${DUPLICATED_CHAINER_ERROR_TEXT}`,
		readonly: `${DUPLICATED_CHAINER_ERROR_TEXT}`,
		unique: `${DUPLICATED_CHAINER_ERROR_TEXT}`,
		updater: `🚨 Cannot add \`.update({ value })\` when \`.readonly({})\` or \`.computed({ compute })\`. ${DUPLICATED_CHAINER_ERROR_TEXT}`,
	} as const;

	/** Randomly generated string used for creating default index names.
	 *
	 * @internal
	 */
	readonly ["~rand"]: string;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly ["~state"]: TGenerics;

	abstract readonly ["~type"]: ColumnTypeEnum;

	constructor(
		config: ColumnConfig_BaseColumnBuilder = clone(
			DEFAULT_COLUMN_BUILDER_CONFIG,
		),
	) {
		this["~rand"] = getRandomUuid();
		this["~cfg"] = config;
	}

	/** Reusable helper for returning a new immutable class instance
	 *
	 * @internal
	 */
	["~fact"]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends ColumnShape_BaseColumnStatePatch,
		TConfig extends
			ColumnConfig_BaseColumnBuilder = ColumnConfig_BaseColumnBuilder<
			TSelf["~state"]
		>,
	>(this: TSelf, updates: TConfig): ColumnMutate_WithPatch<TSelf, TUpdates> {
		const oldConfig = this["~cfg"];

		return new this["~ctor"]({
			...oldConfig,
			...updates,
			idxPaths: normalizeOptionalArray(oldConfig.idxPaths).concat(
				normalizeOptionalArray(updates.idxPaths),
			),
			validator: normalizeOptionalArray(oldConfig.validator).concat(
				normalizeOptionalArray(updates.validator),
			),
		});
	}

	["~throw"](err: string) {
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: err,
		});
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

	/** Creates a "fake" column computed from columns of a table.
	 *
	 * The column will be removed from it's `insert` and `update` types entirely, and cannot be nullable.
	 *
	 * Implictly makes the column readonly.
	 *
	 * NOTE: Overrides `.nullable()`, `.default({ value })`, `.update({ value })`, `.readonly({})`. Only use the reference to the table that owns this.
	 *
	 */
	computed<TSelf extends BaseColumnBuilder>(
		this: TSelf,
		arg: (
			builder: ColumnComputedCallbackArgBuilder<
				NonNullable<TSelf["~state"]["selectSurface"]["valueType"]>
			>,
		) => void,
	): true extends ColumnCanBe_Computed<TSelf["~state"]>
		? ColumnBuild_Computed<TSelf>
		: TSelf["~err"]["computed"] {
		const { computation } = this["~cfg"];

		if (isNotUndefined(computation)) this["~throw"](this["~err"].computed);

		// To combat ts issues, we obtain the computation from the internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const fn = () => {
			const builder = new ColumnComputedCallbackArgBuilder<
				NonNullable<TSelf["~state"]["selectSurface"]["valueType"]>
			>();

			arg(builder);

			return ColumnComputedCallbackArgBuilder.build(builder);
		};

		return this["~fact"]({
			computation: fn,
			defaultVal: undefined,
			isNullable: true,
			isReadonly: true,
			updater: undefined,
		}) as never;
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
	): true extends ColumnCanBe_Default<TSelf["~state"]>
		? ColumnBuild_Default<TSelf>
		: TSelf["~err"]["default"] {
		const { computation, defaultVal } = this["~cfg"];

		if (isNotUndefined(computation) || isNotUndefined(defaultVal))
			this["~throw"](this["~err"].default);

		return this["~fact"]({
			defaultVal: value,
			isNullable: false,
		}) as never;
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
		opts?: ColumnProps_IndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_RegularIndex<TSelf["~state"]>
		? ColumnBuild_RegularIdx<TSelf>
		: TSelf["~err"]["index"] {
		const oldIdxName = this["~cfg"].indexName;

		if (isNotUndefined(oldIdxName)) this["~throw"](this["~err"].index);

		return this["~fact"]({
			idxPaths: opts?.paths,
			indexName: opts?.name ?? `${this["~rand"]}_idx`,
		}) as never;
	}

	/** Explicitly denotes that the column is nullable.
	 *
	 * The column will be optional in it's `insert` type.
	 *
	 * NOTE: Is overridden by `.default({ value })`, `.update({ value })`, `.computed({ compute })`, `.readonly({})`, `.primary({})`.
	 */
	nullable<TSelf extends BaseColumnBuilder>(
		this: TSelf,
	): true extends ColumnCanBe_Nullable<TSelf["~state"]>
		? ColumnBuild_Nullable<TSelf>
		: TSelf["~err"]["nullable"] {
		const { isPrimaryKey, isNullable, isUniqueIndex } = this["~cfg"];

		if (isUniqueIndex || isPrimaryKey || isNullable)
			this["~throw"](this["~err"].nullable);

		return this["~fact"]({
			isNullable: true,
		}) as never;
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
		opts?: ColumnProps_PrimaryIndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_PrimaryIndex<TSelf["~state"]>
		? ColumnBuild_PrimaryIdx<TSelf, TIdxName>
		: TSelf["~err"]["primary"] {
		if (this["~cfg"].isPrimaryKey) this["~throw"](this["~err"].primary);

		return this["~fact"]({
			idxPaths: opts?.path ? [opts.path] : undefined,
			indexName: opts?.name ?? `${this["~rand"]}_primary_idx`,
			isNullable: false,
			isPrimaryKey: true,
			isUniqueIndex: true,
		}) as never;
	}

	/** Prevents modifications to this column after `insert`s.
	 *
	 * The column will be removed entirely from its `insert` and `update` types.
	 *
	 * NOTE: Overrides `.nullable()`, `.update({ value })`.
	 */
	readonly<TSelf extends BaseColumnBuilder>(
		this: TSelf,
	): true extends ColumnCanBe_Readonly<TSelf["~state"]>
		? ColumnBuild_Readonly<TSelf>
		: TSelf["~err"]["readonly"] {
		if (this["~cfg"].isReadonly) this["~throw"](this["~err"].readonly);

		return this["~fact"]({
			isNullable: false,
			isReadonly: true,
			updater: undefined,
		}) as never;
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
	): true extends ColumnCanBe_Update<TSelf["~state"]>
		? ColumnBuild_Update<TSelf>
		: TSelf["~err"]["updater"] {
		const { isReadonly, computation, updater } = this["~cfg"];

		if (isReadonly || isNotUndefined(computation) || isNotUndefined(updater))
			this["~throw"](this["~err"].updater);

		return this["~fact"]({
			isNullable: false,
			updater: value,
		}) as never;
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
		opts?: ColumnProps_IndexBuilder<
			TIdxName,
			TSelf["~state"]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_UniqueIndex<TSelf["~state"]>
		? ColumnBuild_UniqueIdx<TSelf, TIdxName>
		: TSelf["~err"]["unique"] {
		if (this["~cfg"].isUniqueIndex) this["~throw"](this["~err"].unique);

		return this["~fact"]({
			idxPaths: opts?.paths,
			indexName: opts?.name ?? `${this["~rand"]}_unique_idx`,
			isUniqueIndex: true,
		}) as never;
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
		return this["~fact"]({
			validator: fns,
		}) as never;
	}

	/** Uses the given table reference to intializ
	 *
	 * @param tableRef Reference to the table instance needed to build the column
	 * @param key Prop name of the column from the table
	 *
	 * @internal
	 */
	abstract ["~build"](
		table: Table,
		key: string,
	): // If `string` extends name, it means it wasn't directly supplied / the actual name isn't important for the context so we fall back to the one from the key
	BaseColumn;
}

export type ColumnId = Tagged<string, "column-id">;

type CompositeIdxData = Omit<TableCompositeIdxObject, "type">;

type ColumnIndexType =
	| {
			type:
				| typeof ColumnIndexTypeEnum.Index
				| typeof ColumnIndexTypeEnum.Unique
				| typeof ColumnIndexTypeEnum.Primary
				| typeof ColumnIndexTypeEnum.MultiEntry;
			name: string;
			paths?: ReadonlyArray<string>;
	  }
	| {
			type:
				| typeof ColumnIndexTypeEnum.CompositeIndex
				| typeof ColumnIndexTypeEnum.CompositePrimary
				| typeof ColumnIndexTypeEnum.CompositeUnique;
			idxs: ReadonlyArray<CompositeIdxData>;
	  }
	| { type: typeof ColumnIndexTypeEnum.NA };

/** Finalized column state
 *
 * @internal
 */
export abstract class BaseColumn<
	TName extends string = string,
	TGenerics extends ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> {
	readonly id: ColumnId;

	abstract ["~type"]: ColumnTypeEnum;

	declare $infer: {
		insert: ColumnHelper_InferInsertObjectType<BaseColumn<TName, TGenerics>>;
		select: ColumnHelper_InferSelectObjectType<BaseColumn<TName, TGenerics>>;
		update: ColumnHelper_InferUpdateObjectType<BaseColumn<TName, TGenerics>>;
	};

	declare ["~state"]: TGenerics;

	["~cfg"]: ColumnConfig_BaseColumnBuilder<TGenerics>;

	constructor(
		readonly table: Table,
		readonly name: TName,
		config: ColumnConfig_BaseColumnBuilder<TGenerics>,
	) {
		this["~cfg"] = config;
		this.id = `table:[${this.table.name}]_column:[${this.name}]` as ColumnId;
	}

	get idxType(): ColumnIndexType {
		const {
			idxPaths: paths,
			indexName: name,
			isPrimaryKey,
			isUniqueIndex,
		} = this["~cfg"];
		const { isMultiEntryIndex } =
			this instanceof ArrayColumn ? this["~cfg"] : {};

		if (name) {
			if (isPrimaryKey)
				return { name, paths, type: ColumnIndexTypeEnum.Primary };

			if (isUniqueIndex)
				return { name, paths, type: ColumnIndexTypeEnum.Unique };

			if (isMultiEntryIndex)
				return { name, paths, type: ColumnIndexTypeEnum.MultiEntry };

			return { name, paths, type: ColumnIndexTypeEnum.Index };
		}

		// Check for composites
		const compositeIdxs = this.table["~compositeIdxMap"].get(this.id);

		if (compositeIdxs?.length) {
			const primaryIdxData: CompositeIdxData[] = [],
				uniqueIdxData: CompositeIdxData[] = [],
				regularIdxData: CompositeIdxData[] = [];

			for (const idx of compositeIdxs) {
				switch (idx.type) {
					case "index":
						primaryIdxData.push(idx);
						break;
					case "primary":
						uniqueIdxData.push(idx);
						break;
					case "unique":
						regularIdxData.push(idx);
						break;
					default:
						throw DrizzlidbError.fromNever(idx.type);
				}
			}

			if (primaryIdxData.length)
				return {
					idxs: primaryIdxData,
					type: ColumnIndexTypeEnum.CompositePrimary,
				};

			if (uniqueIdxData.length)
				return {
					idxs: uniqueIdxData,
					type: ColumnIndexTypeEnum.CompositeUnique,
				};

			return { idxs: regularIdxData, type: ColumnIndexTypeEnum.CompositeIndex };
		}

		return { type: ColumnIndexTypeEnum.NA };
	}
}
