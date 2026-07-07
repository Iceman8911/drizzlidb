import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";

import { Column, ColumnBuilder } from "./base";
import type { PrimitiveLikeColumnType } from "./shared/enum";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type PrimitiveBuilder = {
	readonly type: PrimitiveLikeColumnType;
} & ((...args: never) => unknown);

type PrimitiveBuilderOrType = PrimitiveLikeColumnType | PrimitiveBuilder;

type InferPrimitiveFromBuilderOrType<
	TPrimitiveLike extends PrimitiveBuilderOrType,
> = TPrimitiveLike extends PrimitiveBuilder
	? TPrimitiveLike["type"]
	: TPrimitiveLike;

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

type InferNestedTypes<TPrimitives extends PrimitiveBuilderOrType[]> =
	TPrimitives extends [
		infer Head extends PrimitiveBuilderOrType,
		...infer Tail extends PrimitiveBuilderOrType[],
	]
		? // The `[number][]` part widens the type to prevent unnecessarily constraining tuples. Like `[string, number]` vs (string | number)[]
			[
				InferPrimitive<InferPrimitiveFromBuilderOrType<Head>>,
				...InferNestedTypes<Tail>,
			][number][]
		: [];

type AtLeastOnePrimitive = [
	PrimitiveBuilderOrType,
	...PrimitiveBuilderOrType[],
];

interface ArrayColumnState extends ColumnState {
	inputType: SupportedPrimitives[];
	outputType: SupportedPrimitives[];
}

interface ArrayColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Array;
}

export class ArrayColumnBuilder<
	const TState extends ArrayColumnState = ArrayColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": ArrayColumnConfig;
	readonly "~column": ArrayColumn<string, (typeof this)["~state"]>;

	/** @internal
	 *
	 * Stores all the possible types that the array may store.
	 *
	 * Only useful for indexes.
	 */
	"~nestedTypes" = new Set<PrimitiveLikeColumnType>();

	constructor(args: AtLeastOnePrimitive) {
		super();

		this["~cfg"] = {
			type: ColumnTypeEnum.Array,
		};

		for (const arg of args) {
			this["~nestedTypes"].add(typeof arg === "function" ? arg.type : arg);
		}
	}

	"~build"<TSelf extends ArrayColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): ArrayColumn<TKey, TSelf["~state"]> {
		return new ArrayColumn(table, key, this["~cfg"]);
	}
}

export class ArrayColumn<
		TName extends string = string,
		TState extends ArrayColumnState = ArrayColumnState,
	>
	extends Column<TName, TState>
	implements KeyPathableColumn
{
	override "~cfg": ArrayColumnConfig;

	constructor(table: string, name: TName, config: ArrayColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(keyPath: "length"): ColumnWithKeyPath {
		return { column: this, keyPath: keyPath, type: ColumnTypeEnum.Number };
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
export function array<TNestedTypes extends AtLeastOnePrimitive>(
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
export function array(...nestedTypes: AtLeastOnePrimitive) {
	return new ArrayColumnBuilder(nestedTypes);
}
export namespace array {
	export const id = ColumnTypeEnum.Array;
}
