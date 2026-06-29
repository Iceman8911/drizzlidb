import type {
	AdapterCompatibleValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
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

export type InferColumnDbType<TColumn extends Column> =
	TColumn extends CustomColumn
		? TColumn["~state"]["dbType"]
		: // fallback to output type for non-custom columns
			TColumn["~state"]["outputType"];

export interface CustomColumnBuilderCodecProp<
	TFrom = unknown,
	TTo extends AdapterCompatibleValue = AdapterCompatibleValue,
> {
	/** Converts the persisted db value back into the userland value. */
	from(val: TTo): TFrom;

	/** Converts the userland value to an indexable one for persistence in the db. */
	to(val: TFrom): TTo;
}

interface CustomColumnState extends ColumnState {
	/** Database value.
	 *
	 * This is the shape of the data persisted in the db.
	 *
	 * It must be of a compatible type, and so may differ from the userland value type.
	 *
	 * It cannot be `null` or `undefined`.
	 *
	 * NOTE: The database could technically store the data in another form depending on support. But for all intents and purposes, that's irrelevant.
	 */
	dbType: AdapterCompatibleValue;
}

interface CustomColumnConfig extends ColumnConfig {
	codec?: CustomColumnBuilderCodecProp;
	readonly type: {
		readonly column: typeof ColumnTypeEnum.Custom;
		nested: ReadonlyArray<PrimitiveLikeColumnType>;
	};
}

type CustomIndexArg<TDbType extends AdapterCompatibleValue> = {
	name?: string;
	path: GetIndexablePathsFromObject<TDbType>;
	type: PrimitiveLikeColumnType;
};

type CustomIndexArgs<
	TDbType extends AdapterCompatibleValue = AdapterCompatibleValue,
> = readonly [CustomIndexArg<TDbType>, ...CustomIndexArg<TDbType>[]];

/** For custom types without a specific builder here. Like custom classes. */
export class CustomColumnBuilder<
	const TState extends CustomColumnState = CustomColumnState,
> extends ColumnBuilder<TState> {
	override readonly "~cfg": CustomColumnConfig;
	declare readonly "~state": TState;

	constructor() {
		super();

		this["~cfg"] = { type: { column: ColumnTypeEnum.Custom, nested: [] } };
	}

	/** Defines how custom data should be converted into and from types compatible with IndexedDB.
	 *
	 * Valuable for custom classes and anything else that cannot be natively represented in indexedDB.
	 */
	codec<
		TSelf extends CustomColumnBuilder,
		TType = TSelf["~state"]["inputType"] & TSelf["~state"]["outputType"],
		TDbType extends AdapterCompatibleValue = TSelf["~state"]["dbType"],
	>(
		this: TSelf,
		fn: CustomColumnBuilderCodecProp<TType, TDbType>,
	): PatchColumnBuilderState<
		TSelf,
		{ inputType: TType; outputType: TType; dbType: TDbType },
		CustomColumnState
	>;
	codec(fn: CustomColumnBuilderCodecProp) {
		if (this["~cfg"].codec)
			this["~throw"]("A codec has already been set, and cannot be replaced.");

		this["~cfg"].codec = fn;

		return this;
	}

	override index<TSelf extends CustomColumnBuilder>(
		this: TSelf,
		...idxArgs: CustomIndexArgs<TSelf["~state"]["dbType"]>
	): TSelf;

	override index<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override index(...idxArgs: CustomIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	override primary<TSelf extends CustomColumnBuilder>(
		this: TSelf,
		...idxArgs: CustomIndexArgs<TSelf["~state"]["dbType"]>
	): TSelf;

	override primary<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override primary(...idxArgs: CustomIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	override unique<TSelf extends CustomColumnBuilder>(
		this: TSelf,
		...idxArgs: CustomIndexArgs<TSelf["~state"]["dbType"]>
	): TSelf;

	override unique<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override unique(...idxArgs: CustomIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	"~build"<TSelf extends CustomColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): CustomColumn<TKey, TSelf["~state"]> {
		if (!this["~cfg"].codec) this["~throw"]("Codec missing! Call '.codec()'");

		return new CustomColumn(table, key, this["~cfg"]);
	}
}

type CustomColumnDefaultState<
	TInputType,
	TDbType extends AdapterCompatibleValue,
> = Satisfies<
	{
		inputType: TInputType;
		outputType: TInputType;
		dbType: TDbType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	CustomColumnState
>;

export const custom = <TinputType, TDbType extends AdapterCompatibleValue>() =>
	new CustomColumnBuilder<CustomColumnDefaultState<TinputType, TDbType>>();

export class CustomColumn<
	TName extends string = string,
	TGenerics extends CustomColumnState = CustomColumnState,
> extends Column<TName, TGenerics> {
	override "~cfg": CustomColumnConfig;

	constructor(table: Table, name: TName, config: CustomColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
