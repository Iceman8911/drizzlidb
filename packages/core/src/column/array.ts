import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import {
	ColumnIndexTypeEnum,
	type PrimitiveLikeColumnType,
} from "./shared/enum";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type InferPrimitive<TPrimitive extends PrimitiveLikeColumnType> =
	TPrimitive extends typeof ColumnTypeEnum.String
		? string
		: TPrimitive extends typeof ColumnTypeEnum.Number
			? number
			: TPrimitive extends typeof ColumnTypeEnum.Boolean
				? boolean
				: TPrimitive extends typeof ColumnTypeEnum.Bigint
					? bigint
					: TPrimitive extends typeof ColumnTypeEnum.Date
						? Date
						: never;

type SupportedPrimitives = InferPrimitive<PrimitiveLikeColumnType>;

type InferNestedTypes<TPrimitives extends PrimitiveLikeColumnType[]> =
	TPrimitives extends [
		infer Head extends PrimitiveLikeColumnType,
		...infer Tail extends PrimitiveLikeColumnType[],
	]
		? // The `[number][]` part widens the type to prevent unnecessarily constraining tuples. Like `[string, number]` vs (string | number)[]
			[InferPrimitive<Head>, ...InferNestedTypes<Tail>][number][]
		: [];

interface ArrayColumnState extends ColumnState {
	inputType: SupportedPrimitives[];
	outputType: SupportedPrimitives[];
}

interface ArrayColumnConfig extends ColumnConfig {
	readonly type: {
		readonly column: typeof ColumnTypeEnum.Array;
		readonly nested: PrimitiveLikeColumnType[];
	};
}

type IndexArg = {
	name?: string;

	/** Assumming the user wants to index the array's length */
	path?: "length";
};

type IndexArgs = [IndexArg] | [IndexArg, IndexArg];

export class ArrayColumnBuilder<
	const TState extends ArrayColumnState = ArrayColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": ArrayColumnConfig;

	constructor(nestedTypes: PrimitiveLikeColumnType[]) {
		super();

		this["~cfg"] = {
			type: { column: ColumnTypeEnum.Array, nested: nestedTypes },
		};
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
	multiEntry<TSelf extends ArrayColumnBuilder>(
		this: TSelf,
		// No "path" support since it doesn't really make much sense. Like what will the key path target?
		opts?: { name?: string },
	): TSelf;
	multiEntry(opts: { name?: string } = {}) {
		const { name = `${this["~rand"]}_multientry_idx` } = opts;

		if (this["~getIdxType"](ColumnIndexTypeEnum.Unique))
			this["~throw"](
				"For simplicity reasons, unique array builders cannot be multientry",
			);

		if (this["~getIdxType"](ColumnIndexTypeEnum.MultiEntry))
			this["~throw"]("Cannot call '.multiEntry()' multiple times");

		this["~cfg"].idxs = [{ name, type: ColumnIndexTypeEnum.MultiEntry }];

		return this;
	}

	override index<TSelf extends ArrayColumnBuilder>(
		this: TSelf,
		...args: IndexArgs
	): TSelf;

	override index<TSelf extends ColumnBuilder>(
		this: TSelf,
		...args: { name?: string }[]
	): TSelf;

	override index(...args: IndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			args as never,
			ColumnIndexTypeEnum.Index,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	override primary<TSelf extends ArrayColumnBuilder>(
		this: TSelf,
		...arg: IndexArgs
	): TSelf;

	override primary<TSelf extends ColumnBuilder>(
		this: TSelf,
		...args: { name?: string }[]
	): TSelf;

	override primary(idxArg: IndexArg) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			[idxArg] as never,
			ColumnIndexTypeEnum.Primary,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);
		this["~cfg"].isNullable = false;

		return this;
	}

	override unique<TSelf extends ArrayColumnBuilder>(
		this: TSelf,
		...args: IndexArgs
	): TSelf;

	override unique<TSelf extends ColumnBuilder>(
		this: TSelf,
		...args: { name?: string }[]
	): TSelf;

	override unique(...args: IndexArgs) {
		if (this["~getIdxType"](ColumnIndexTypeEnum.MultiEntry))
			this["~throw"](
				"For simplicity reasons, multientry array builders cannot be unique",
			);

		const idxsToAdd = this["~normalizeIdxArgs"](
			args as never,
			ColumnIndexTypeEnum.Unique,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	"~build"<TSelf extends ArrayColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): ArrayColumn<TKey, TSelf["~state"]> {
		return new ArrayColumn(table, key, this["~cfg"]);
	}
}

export class ArrayColumn<
	TName extends string = string,
	TGenerics extends ArrayColumnState = ArrayColumnState,
> extends Column<TName, TGenerics> {
	override "~cfg": ArrayColumnConfig;

	constructor(table: Table, name: TName, config: ArrayColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

type ArrayColumnDefaultState = Satisfies<
	{
		inputType: SupportedPrimitives[];
		outputType: SupportedPrimitives[];
		indexType: "none";
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
		hasSetNestedTypes: false;
	},
	ArrayColumnState
>;

/** Requires a list of all the types that this column will eventually contain */
export function array<
	TNestedTypes extends [PrimitiveLikeColumnType, ...PrimitiveLikeColumnType[]],
>(
	...nestedTypes: TNestedTypes
): PatchColumnBuilderState<
	ArrayColumnBuilder<ArrayColumnDefaultState>,
	{
		inputType: InferNestedTypes<TNestedTypes>;
		outputType: InferNestedTypes<TNestedTypes>;
		hasSetNestedTypes: true;
	},
	ArrayColumnState
>;
export function array(...nestedTypes: PrimitiveLikeColumnType[]) {
	return new ArrayColumnBuilder(nestedTypes);
}
