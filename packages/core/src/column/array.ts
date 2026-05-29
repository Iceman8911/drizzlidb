/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
	DUPLICATED_CHAINER_ERROR_TEXT,
} from "repo/column/base";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
import type { DeepPartial, Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";
import type { MergeDeep } from "type-fest";

type PrimitiveCtor =
	| StringConstructor
	| NumberConstructor
	| BooleanConstructor
	| BigIntConstructor
	| DateConstructor;

type InferPrimitive<TPrimitive extends PrimitiveCtor> =
	TPrimitive extends StringConstructor
		? string
		: TPrimitive extends NumberConstructor
			? number
			: TPrimitive extends BooleanConstructor
				? boolean
				: TPrimitive extends BigIntConstructor
					? bigint
					: TPrimitive extends DateConstructor
						? Date
						: never;

type SupportedPrimitives = InferPrimitive<PrimitiveCtor>;

type InferPrimitives<TPrimitives extends PrimitiveCtor[]> =
	TPrimitives extends [
		infer Head extends PrimitiveCtor,
		...infer Tail extends PrimitiveCtor[],
	]
		? [InferPrimitive<Head>, ...InferPrimitives<Tail>]
		: [];

type ArrayColumnState = MergeDeep<
	ColumnShape_BaseColumnState,
	{ indexMeta: { isMultiEntry: boolean } }
>;

type SatisfiesArrayColumnStatePatch<T extends DeepPartial<ArrayColumnState>> =
	T;

type DefaultArrayColumnState<
	TType extends SupportedPrimitives = SupportedPrimitives,
> = Satisfies<
	{
		other: {
			dbType: TType[];
		};
		indexMeta: {
			isEnabled: false;
			isMultiEntry: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: TType[];
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: TType[];
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: TType[];
			hasUpdateVal: false;
		};
	},
	ArrayColumnState
>;

type ArrayColumnBuilderConfig<
	TGenerics extends ArrayColumnState = ArrayColumnState,
> = ColumnConfig_BaseColumnBuilder<TGenerics> & {
	isMultiEntryIndex?: boolean;
};

const DEFAULT_ARRAY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies ArrayColumnBuilderConfig;

/** For simplicity, unique indexes cannot be multi entry, since while technically legal, the uniqueness is checked per array element, so having 2 rows with ["a"], and ["a", "b"] is invalid in IDB. */
type CanHaveUniqueOrMultiEntryIndex<
	TGenerics extends ColumnShape_BaseColumnState,
> = true extends TGenerics["indexMeta"]["isUnique"]
	? false
	: TGenerics extends ArrayColumnState
		? true extends TGenerics["indexMeta"]["isMultiEntry"]
			? false
			: true
		: true;

type WithOf<
	TBuilder extends _ArrayColumnBuilder,
	TType extends InferPrimitive<PrimitiveCtor>,
> = ColumnMutate_WithPatch<
	TBuilder,
	SatisfiesArrayColumnStatePatch<{
		other: { dbType: TType[] };
		selectSurface: { valueType: TType[] };
		updateSurface: { valueType: TType[] };
		insertSurface: { valueType: TType[] };
	}>
>;

type WithUniqueIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	SatisfiesArrayColumnStatePatch<{
		indexMeta: {
			isEnabled: true;
			isMultiEntry: false;
			isUnique: true;
			name: TIdxName;
		};
	}>
>;

type WithMultiEntryIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	SatisfiesArrayColumnStatePatch<{
		indexMeta: {
			isEnabled: true;
			isMultiEntry: true;
			name: TIdxName;
		};
	}>
>;

const ArrayError = "~arrErr" as const;
type ArrayError = typeof ArrayError;

class _ArrayColumnBuilder<
	const TGenerics extends ArrayColumnState = ArrayColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly ["~state"]: TGenerics;
	override readonly ["~cfg"]: ArrayColumnBuilderConfig;

	["~type"] = ColumnTypeEnum.Array;

	/** @internal */
	readonly [ArrayError] = {
		multiEntryOrUnique: `🚨 For simplicity, multi entry indexes cannot be unique and vice versa, since while technically legal, the uniqueness is checked per array element, so having 2 rows with [1], and [1, 2] is invalid in IDB. ${DUPLICATED_CHAINER_ERROR_TEXT}`,
	} as const;

	constructor(
		config: ArrayColumnBuilderConfig = clone(
			DEFAULT_ARRAY_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Declare that the column stores an array of primitive values. If you need complex / deeply nested types, use the `jsonColumn()` builder.
	 *
	 * @param _ctors no runtime purpose. solely for type inference
	 *
	 * @example
	 *
	 * const numberArrayColumnBuilder = array("numberArray").of(Number);
	 *
	 * const stringOrBigIntArrayColumnBuilder = array("stringOrBigIntArray").of(String, BigInt);
	 *
	 * const dateArrayColumnBuilder = array().of(Date);
	 */
	of<
		TPrimitiveCtors extends PrimitiveCtor[],
		TSelf extends _ArrayColumnBuilder,
	>(
		this: TSelf,
		..._ctors: TPrimitiveCtors
	): WithOf<TSelf, InferPrimitives<TPrimitiveCtors>[number]> {
		return this as never;
	}

	/**
	 * Enables IndexedDB multiEntry indexing for this column.
	 *
	 * When enabled, if the column value is an array, each element is
	 * indexed separately instead of indexing the array as a single value.
	 *
	 * Example:
	 *   tags = ["js", "ts"]
	 *
	 * Without multiEntry:
	 *   index stores: ["js", "ts"] as a single key
	 *
	 * With multiEntry:
	 *   index stores: "js" → row, "ts" → row
	 *
	 * Notes:
	 * - Does not apply to composite (multi-column) indexes.
	 * - Affects how equality queries on this field behave.
	 */

	multiEntry<
		TSelf extends _ArrayColumnBuilder,
		const TIdxName extends string = `${string}_multi_entry_idx`,
	>(
		this: TSelf,
		opts?: { name?: TIdxName },
	): true extends CanHaveUniqueOrMultiEntryIndex<TSelf["~state"]>
		? WithMultiEntryIndex<TSelf, TIdxName>
		: TSelf[ArrayError]["multiEntryOrUnique"] {
		const { name } = opts ?? {};
		const { isUniqueIndex, isMultiEntryIndex } = this["~cfg"];

		if (isUniqueIndex || isMultiEntryIndex)
			this["~throw"](this[ArrayError].multiEntryOrUnique);

		return this["~fact"]({
			indexName: name ?? `${this["~rand"]}_multi_entry_idx`,
			isMultiEntryIndex: true,
		}) as never;
	}

	override unique<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = `${string}_unique_idx`,
	>(
		this: TSelf,
		opts?: { name?: TIdxName },
	): true extends CanHaveUniqueOrMultiEntryIndex<TSelf["~state"]>
		? WithUniqueIndex<TSelf, TIdxName>
		: _ArrayColumnBuilder[ArrayError]["multiEntryOrUnique"];

	override unique<
		TSelf extends _ArrayColumnBuilder,
		const TIdxName extends string = `${string}_unique_idx`,
	>(
		this: TSelf,
		opts?: { name?: TIdxName },
	): true extends CanHaveUniqueOrMultiEntryIndex<TSelf["~state"]>
		? WithUniqueIndex<TSelf, TIdxName>
		: _ArrayColumnBuilder[ArrayError]["multiEntryOrUnique"];

	override unique(this: _ArrayColumnBuilder, opts?: { name?: string }) {
		const { name } = opts ?? {};
		const { isUniqueIndex, isMultiEntryIndex } = this["~cfg"];

		if (isUniqueIndex || isMultiEntryIndex)
			this["~throw"](this[ArrayError].multiEntryOrUnique);

		return super.unique({ name }) as never;
	}

	["~build"]<TSelf extends _ArrayColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): ArrayColumn<TKey, TSelf["~state"]> {
		return new ArrayColumn(table, key, this["~cfg"]) as never;
	}
}

export class ArrayColumn<
	TName extends string = string,
	TGenerics extends ArrayColumnState = ArrayColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: ArrayColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Array;

	constructor(
		table: Table,
		name: TName,
		config: ArrayColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
/**
 *
 * @param name Optional name for the column in storage. Changing this WILL lose saved data.
 * @returns an array column builder instance
 *
 * @example
 *
 * // Declaring type via generic
 * const stringArrBuilder = array<"stringArr", string>("stringArr");
 *
 * // Declaring type via method chaining with primitive constructor
 * const numberArrBuilder = array("numberArr").of(Number);
 */
export const ArrayColumnBuilder = <
	TTPrimitiveType extends InferPrimitive<PrimitiveCtor>,
>() => new _ArrayColumnBuilder<DefaultArrayColumnState<TTPrimitiveType>>();
