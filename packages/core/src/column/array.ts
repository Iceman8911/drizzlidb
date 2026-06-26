/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import type { MergeDeep } from "type-fest";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { DeepPartial, Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnIndexTypeEnum } from "./shared/enum";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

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
> = ColumnConfig_BaseColumnBuilder<TGenerics> & {};

const DEFAULT_ARRAY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
	type: {
		column: ColumnTypeEnum.Array,
	},
} as const satisfies ArrayColumnBuilderConfig;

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

type WithRegularIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	SatisfiesArrayColumnStatePatch<{
		indexMeta: {
			isEnabled: true;
			isMultiEntry: false;
			isUnique: false;
			name: TIdxName;
		};
	}>
>;

type WithPrimaryIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	SatisfiesArrayColumnStatePatch<{
		indexMeta: {
			isEnabled: true;
			isMultiEntry: false;
			isUnique: true;
			isPrimaryKey: true;
			name: TIdxName;
		};
	}>
>;

type IndexArg<TName extends string = string> = {
	name?: TName;
} & (
	| {
			path: "length";
			type: typeof ColumnTypeEnum.Number;
	  }
	| {
			path?: unknown;
			/** What type(s) that the array will contain */
			type: ColumnTypeEnum | ReadonlyArray<ColumnTypeEnum>;
	  }
);

class _ArrayColumnBuilder<
	const TGenerics extends ArrayColumnState = ArrayColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly "~state": TGenerics;
	override readonly "~cfg": ArrayColumnBuilderConfig;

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
		const TIdxName extends string = `${string}_multientry_idx`,
	>(
		this: TSelf,
		// No "path" support since it doesn't really make much sense. Like what will the key path target?
		opts?: { name?: TIdxName },
	): WithMultiEntryIndex<TSelf, TIdxName> {
		const { name = `${this["~rand"]}_multientry_idx` } = opts ?? {};

		if (this["~getIdxType"](ColumnIndexTypeEnum.Unique))
			this["~throw"](
				"For simplicity reasons, unique array builders cannot be multientry",
			);

		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.idxs = [{ name, type: ColumnIndexTypeEnum.MultiEntry }];

		return this["~fact"](clonedConfig);
	}

	override index<
		TSelf extends _ArrayColumnBuilder,
		const TIdxName extends string = `${string}_regular_idx`,
	>(this: TSelf, arg: IndexArg<TIdxName>): WithRegularIndex<TSelf, TIdxName>;

	override index<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = `${string}_regular_idx`,
	>(this: TSelf, opts: { name?: TIdxName }): WithRegularIndex<TSelf, TIdxName>;

	override index(
		this: _ArrayColumnBuilder,
		...idxArgs: readonly [IndexArg, ...IndexArg[]]
	) {
		const clonedConfig = _ArrayColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Array,
			nested: idxArgs.flatMap((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	override primary<
		TSelf extends _ArrayColumnBuilder,
		const TIdxName extends string = `${string}_primary_idx`,
	>(this: TSelf, arg: IndexArg<TIdxName>): WithPrimaryIndex<TSelf, TIdxName>;

	override primary<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = `${string}_primary_idx`,
	>(this: TSelf, opts: { name?: TIdxName }): WithPrimaryIndex<TSelf, TIdxName>;

	override primary(
		this: _ArrayColumnBuilder,
		...idxArgs: readonly [IndexArg, ...IndexArg[]]
	) {
		const clonedConfig = _ArrayColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Array,
			nested: idxArgs.flatMap((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;
		clonedConfig.isNullable = false;

		return this["~fact"](clonedConfig);
	}

	override unique<
		TSelf extends _ArrayColumnBuilder,
		const TIdxName extends string = `${string}_unique_idx`,
	>(this: TSelf, arg: IndexArg<TIdxName>): WithUniqueIndex<TSelf, TIdxName>;

	override unique<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = `${string}_unique_idx`,
	>(this: TSelf, opts: IndexArg<TIdxName>): WithUniqueIndex<TSelf, TIdxName>;

	override unique(
		this: _ArrayColumnBuilder,
		...idxArgs: readonly [IndexArg, ...IndexArg[]]
	) {
		const clonedConfig = _ArrayColumnBuilder["~clone"](this["~cfg"]);

		if (this["~getIdxType"](ColumnIndexTypeEnum.MultiEntry))
			this["~throw"](
				"For simplicity reasons, multientry array builders cannot be unique",
			);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Array,
			nested: idxArgs.flatMap((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	"~build"<TSelf extends _ArrayColumnBuilder, TKey extends string>(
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
	override "~cfg": ArrayColumnBuilderConfig<TGenerics>;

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
