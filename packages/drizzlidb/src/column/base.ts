/** biome-ignore-all lint/suspicious/noExplicitAny: <To accept any builder type> */
import type { Promisable } from "type-fest";
import type { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import {
	clone,
	getRandomUuid,
	isNotUndefined,
	normalizeOptionalArray,
} from "../shared/util";
import type { Table } from "../table/table";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	ColumnBuilderHelper_Ctor,
	ColumnBuilderHelper_Err,
	ColumnBuilderHelper_Factory,
	ColumnBuilderHelper_RandName,
	ColumnBuilderHelper_State,
	ColumnBuilderHelper_Throw,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import type {
	ColumnHelper_InferInsertObjectType,
	ColumnHelper_InferSelectObjectType,
	ColumnHelper_InferUpdateObjectType,
} from "./shared/column-helpers";
import {
	ColumnHelper_Config,
	ColumnHelper_State,
	ColumnHelper_Type,
} from "./shared/column-helpers";
import { ColumnComputedCallbackArgBuilder } from "./shared/computed";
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

const { SchemaInvalid } = DrizzlidbErrorCodeEnum;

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
	readonly [ColumnBuilderHelper_Ctor] = this.constructor as {
		new <const TGenerics extends ColumnShape_BaseColumnState>(
			config?: ColumnConfig_BaseColumnBuilder<TGenerics>,
		): any;
	};

	/** Keep this as a one-level flat object.
	 *
	 * @internal
	 */
	readonly [ColumnBuilderHelper_Config]: ColumnConfig_BaseColumnBuilder<TGenerics>;

	/** Error messages.
	 *
	 * @internal
	 */
	readonly [ColumnBuilderHelper_Err] = {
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
	readonly [ColumnBuilderHelper_RandName]: string;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly [ColumnBuilderHelper_State]: TGenerics;

	abstract readonly [ColumnBuilderHelper_Type]: ColumnTypeEnum;

	constructor(
		config: ColumnConfig_BaseColumnBuilder = clone(
			DEFAULT_COLUMN_BUILDER_CONFIG,
		),
	) {
		this[ColumnBuilderHelper_RandName] = getRandomUuid();
		this[ColumnBuilderHelper_Config] = config;
	}

	/** Reusable helper for returning a new immutable class instance
	 *
	 * @internal
	 */
	[ColumnBuilderHelper_Factory]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends ColumnShape_BaseColumnStatePatch,
		TConfig extends
			ColumnConfig_BaseColumnBuilder = ColumnConfig_BaseColumnBuilder<
			TSelf[ColumnBuilderHelper_State]
		>,
	>(this: TSelf, updates: TConfig): ColumnMutate_WithPatch<TSelf, TUpdates> {
		const oldConfig = this[ColumnBuilderHelper_Config];

		return new this[ColumnBuilderHelper_Ctor]({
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

	[ColumnBuilderHelper_Throw](err: string) {
		throw new DrizzlidbError({
			code: SchemaInvalid,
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
				NonNullable<
					TSelf[ColumnBuilderHelper_State]["selectSurface"]["valueType"]
				>
			>,
		) => void,
	): true extends ColumnCanBe_Computed<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_Computed<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["computed"] {
		const { computation } = this[ColumnBuilderHelper_Config];

		if (isNotUndefined(computation))
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].computed);

		// To combat ts issues, we obtain the computation from the internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const fn = () => {
			const builder = new ColumnComputedCallbackArgBuilder<
				NonNullable<
					TSelf[ColumnBuilderHelper_State]["selectSurface"]["valueType"]
				>
			>();

			arg(builder);

			return ColumnComputedCallbackArgBuilder.build(builder);
		};

		return this[ColumnBuilderHelper_Factory]({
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
		{
			value,
		}: {
			value: ColumnConfig_BaseColumnBuilder<
				TSelf[ColumnBuilderHelper_State]
			>["defaultVal"];
		},
	): true extends ColumnCanBe_Default<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_Default<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["default"] {
		const { computation, defaultVal } = this[ColumnBuilderHelper_Config];

		if (isNotUndefined(computation) || isNotUndefined(defaultVal))
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].default);

		return this[ColumnBuilderHelper_Factory]({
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
			TSelf[ColumnBuilderHelper_State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_RegularIndex<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_RegularIdx<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["index"] {
		const oldIdxName = this[ColumnBuilderHelper_Config].indexName;

		if (isNotUndefined(oldIdxName))
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].index);

		return this[ColumnBuilderHelper_Factory]({
			idxPaths: opts?.paths,
			indexName: opts?.name ?? `${this[ColumnBuilderHelper_RandName]}_idx`,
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
	): true extends ColumnCanBe_Nullable<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_Nullable<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["nullable"] {
		const { isPrimaryKey, isNullable, isUniqueIndex } =
			this[ColumnBuilderHelper_Config];

		if (isUniqueIndex || isPrimaryKey || isNullable)
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].nullable);

		return this[ColumnBuilderHelper_Factory]({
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
			TSelf[ColumnBuilderHelper_State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_PrimaryIndex<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_PrimaryIdx<TSelf, TIdxName>
		: TSelf[ColumnBuilderHelper_Err]["primary"] {
		if (this[ColumnBuilderHelper_Config].isPrimaryKey)
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].primary);

		return this[ColumnBuilderHelper_Factory]({
			idxPaths: opts?.path ? [opts.path] : undefined,
			indexName:
				opts?.name ?? `${this[ColumnBuilderHelper_RandName]}_primary_idx`,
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
	): true extends ColumnCanBe_Readonly<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_Readonly<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["readonly"] {
		if (this[ColumnBuilderHelper_Config].isReadonly)
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].readonly);

		return this[ColumnBuilderHelper_Factory]({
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
		{
			value,
		}: {
			value: ColumnConfig_BaseColumnBuilder<
				TSelf[ColumnBuilderHelper_State]
			>["updater"];
		},
	): true extends ColumnCanBe_Update<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_Update<TSelf>
		: TSelf[ColumnBuilderHelper_Err]["updater"] {
		const { isReadonly, computation, updater } =
			this[ColumnBuilderHelper_Config];

		if (isReadonly || isNotUndefined(computation) || isNotUndefined(updater))
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].updater);

		return this[ColumnBuilderHelper_Factory]({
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
			TSelf[ColumnBuilderHelper_State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe_UniqueIndex<TSelf[ColumnBuilderHelper_State]>
		? ColumnBuild_UniqueIdx<TSelf, TIdxName>
		: TSelf[ColumnBuilderHelper_Err]["unique"] {
		if (this[ColumnBuilderHelper_Config].isUniqueIndex)
			this[ColumnBuilderHelper_Throw](this[ColumnBuilderHelper_Err].unique);

		return this[ColumnBuilderHelper_Factory]({
			idxPaths: opts?.paths,
			indexName:
				opts?.name ?? `${this[ColumnBuilderHelper_RandName]}_unique_idx`,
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
				val: TSelf[ColumnBuilderHelper_State]["insertSurface"]["valueType"],
			) => Promisable<boolean | string>
		>
	): TSelf {
		return this[ColumnBuilderHelper_Factory]({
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
	abstract [ColumnBuilderHelper_Build](
		table: Table,
		key: string,
	): // If `string` extends name, it means it wasn't directly supplied / the actual name isn't important for the context so we fall back to the one from the key
	BaseColumn;
}

/** Finalized column state
 *
 * @internal
 */
export abstract class BaseColumn<
	TName extends string = string,
	TGenerics extends ColumnShape_BaseColumnState = ColumnShape_BaseColumnState,
> {
	abstract [ColumnHelper_Type]: ColumnTypeEnum;

	declare $infer: {
		insert: ColumnHelper_InferInsertObjectType<BaseColumn<TName, TGenerics>>;
		select: ColumnHelper_InferSelectObjectType<BaseColumn<TName, TGenerics>>;
		update: ColumnHelper_InferUpdateObjectType<BaseColumn<TName, TGenerics>>;
	};

	declare [ColumnHelper_State]: TGenerics;

	[ColumnHelper_Config]: ColumnConfig_BaseColumnBuilder<TGenerics>;

	constructor(
		readonly table: Table,
		readonly name: TName,
		config: ColumnConfig_BaseColumnBuilder<TGenerics>,
	) {
		this[ColumnHelper_Config] = config;
	}
}
