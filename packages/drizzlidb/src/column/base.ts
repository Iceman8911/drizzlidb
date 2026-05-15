/** biome-ignore-all lint/suspicious/noExplicitAny: <To accept any builder type> */
import type { PartialDeep, Promisable } from "type-fest";
import type { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import {
	clone,
	getRandomUuid,
	isNotUndefined,
	normalizeOptionalArray,
} from "../shared/util";
import type { Table } from "../table/table";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import { ColumnComputedCallbackArgBuilder } from "./shared/computed";
import type { ColumnBuild } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnCanBe } from "./shared/types/column-guards";
import type { ColumnMutate } from "./shared/types/column-mutate";
import type { ColumnProps } from "./shared/types/column-props";
import type { ColumnShape } from "./shared/types/column-shape";

export const DEFAULT_COLUMN_BUILDER_CONFIG =
	{} as const satisfies ColumnConfig.BaseColumnBuilder;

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
		ColumnShape.BaseColumnState = ColumnShape.BaseColumnState,
> {
	/** @internal */
	readonly [ColumnBuilderHelper.Ctor] = this.constructor as {
		new <const TGenerics extends ColumnShape.BaseColumnState>(
			config?: ColumnConfig.BaseColumnBuilder<TGenerics>,
		): any;
	};

	/** Keep this as a one-level flat object.
	 *
	 * @internal
	 */
	readonly [ColumnBuilderHelper.Config]: ColumnConfig.BaseColumnBuilder<TGenerics>;

	/** Error messages.
	 *
	 * @internal
	 */
	readonly [ColumnBuilderHelper.Err] = {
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
	readonly [ColumnBuilderHelper.RandName]: string;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly [ColumnBuilderHelper.State]: TGenerics;

	abstract readonly [ColumnBuilderHelper.Type]: ColumnTypeEnum;

	constructor(
		config: ColumnConfig.BaseColumnBuilder = clone(
			DEFAULT_COLUMN_BUILDER_CONFIG,
		),
	) {
		this[ColumnBuilderHelper.RandName] = getRandomUuid();
		this[ColumnBuilderHelper.Config] = config;
	}

	/** Reusable helper for returning a new immutable class instance
	 *
	 * @internal
	 */
	[ColumnBuilderHelper.Factory]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends PartialDeep<ColumnShape.BaseColumnState>,
		TConfig extends PartialDeep<ColumnConfig.BaseColumnBuilder> = PartialDeep<
			ColumnConfig.BaseColumnBuilder<TSelf[ColumnBuilderHelper.State]>
		>,
	>(this: TSelf, updates: TConfig): ColumnMutate.WithPatch<TSelf, TUpdates> {
		const oldConfig = this[ColumnBuilderHelper.Config];

		return new this[ColumnBuilderHelper.Ctor]({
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

	[ColumnBuilderHelper.Throw](err: string) {
		throw new DrizzlidbError({
			code: SchemaInvalid,
			details: {
				type: this[ColumnBuilderHelper.Type],
			},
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
	): ColumnBuild.Brand<TSelf, TBrand> {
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
					TSelf[ColumnBuilderHelper.State]["selectSurface"]["valueType"]
				>
			>,
		) => void,
	): true extends ColumnCanBe.Computed<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.Computed<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["computed"] {
		const { computation } = this[ColumnBuilderHelper.Config];

		if (isNotUndefined(computation))
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].computed);

		// To combat ts issues, we obtain the computation from the internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const fn = () => {
			const builder = new ColumnComputedCallbackArgBuilder<
				NonNullable<
					TSelf[ColumnBuilderHelper.State]["selectSurface"]["valueType"]
				>
			>();

			arg(builder);

			return ColumnComputedCallbackArgBuilder.build(builder);
		};

		return this[ColumnBuilderHelper.Factory]({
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
			value: ColumnConfig.BaseColumnBuilder<
				TSelf[ColumnBuilderHelper.State]
			>["defaultVal"];
		},
	): true extends ColumnCanBe.Default<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.Default<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["default"] {
		const { computation, defaultVal } = this[ColumnBuilderHelper.Config];

		if (isNotUndefined(computation) || isNotUndefined(defaultVal))
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].default);

		return this[ColumnBuilderHelper.Factory]({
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
		opts?: ColumnProps.IndexBuilder<
			TIdxName,
			TSelf[ColumnBuilderHelper.State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe.RegularIndex<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.RegularIdx<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["index"] {
		const oldIdxName = this[ColumnBuilderHelper.Config].indexName;

		if (isNotUndefined(oldIdxName))
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].index);

		return this[ColumnBuilderHelper.Factory]({
			idxPaths: opts?.paths,
			indexName: opts?.name ?? `${this[ColumnBuilderHelper.RandName]}_idx`,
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
	): true extends ColumnCanBe.Nullable<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.Nullable<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["nullable"] {
		const { isPrimaryKey, isNullable, isUniqueIndex } =
			this[ColumnBuilderHelper.Config];

		if (isUniqueIndex || isPrimaryKey || isNullable)
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].nullable);

		return this[ColumnBuilderHelper.Factory]({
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
		opts?: ColumnProps.IndexBuilder<
			TIdxName,
			TSelf[ColumnBuilderHelper.State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe.PrimaryIndex<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.PrimaryIdx<TSelf, TIdxName>
		: TSelf[ColumnBuilderHelper.Err]["primary"] {
		if (this[ColumnBuilderHelper.Config].isPrimaryKey)
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].primary);

		return this[ColumnBuilderHelper.Factory]({
			idxPaths: opts?.paths,
			indexName:
				opts?.name ?? `${this[ColumnBuilderHelper.RandName]}_primary_idx`,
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
	): true extends ColumnCanBe.Readonly<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.Readonly<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["readonly"] {
		if (this[ColumnBuilderHelper.Config].isReadonly)
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].readonly);

		return this[ColumnBuilderHelper.Factory]({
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
			value: ColumnConfig.BaseColumnBuilder<
				TSelf[ColumnBuilderHelper.State]
			>["updater"];
		},
	): true extends ColumnCanBe.Update<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.Update<TSelf>
		: TSelf[ColumnBuilderHelper.Err]["updater"] {
		const { isReadonly, computation, updater } =
			this[ColumnBuilderHelper.Config];

		if (isReadonly || isNotUndefined(computation) || isNotUndefined(updater))
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].updater);

		return this[ColumnBuilderHelper.Factory]({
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
		opts?: ColumnProps.IndexBuilder<
			TIdxName,
			TSelf[ColumnBuilderHelper.State]["other"]["dbType"]
		>,
	): true extends ColumnCanBe.UniqueIndex<TSelf[ColumnBuilderHelper.State]>
		? ColumnBuild.UniqueIdx<TSelf, TIdxName>
		: TSelf[ColumnBuilderHelper.Err]["unique"] {
		if (this[ColumnBuilderHelper.Config].isUniqueIndex)
			this[ColumnBuilderHelper.Throw](this[ColumnBuilderHelper.Err].unique);

		return this[ColumnBuilderHelper.Factory]({
			idxPaths: opts?.paths,
			indexName:
				opts?.name ?? `${this[ColumnBuilderHelper.RandName]}_unique_idx`,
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
				val: TSelf[ColumnBuilderHelper.State]["insertSurface"]["valueType"],
			) => Promisable<boolean | string>
		>
	): TSelf {
		return this[ColumnBuilderHelper.Factory]({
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
	abstract [ColumnBuilderHelper.Build](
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
	TGenerics extends ColumnShape.BaseColumnState = ColumnShape.BaseColumnState,
> {
	abstract [ColumnHelper.Type]: ColumnTypeEnum;

	declare $infer: {
		insert: ColumnHelper.InferInsertObjectType<BaseColumn<TName, TGenerics>>;
		select: ColumnHelper.InferSelectObjectType<BaseColumn<TName, TGenerics>>;
		update: ColumnHelper.InferUpdateObjectType<BaseColumn<TName, TGenerics>>;
	};

	declare [ColumnHelper.State]: TGenerics;

	[ColumnHelper.Config]: ColumnConfig.BaseColumnBuilder<TGenerics>;

	constructor(
		readonly table: Table,
		readonly name: TName,
		config: ColumnConfig.BaseColumnBuilder<TGenerics>,
	) {
		this[ColumnHelper.Config] = config;
	}
}
