import type {
	AdapterCompatibleValue,
	GetIndexablePathsFromObject,
} from "@/adapter/shared";
import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import { createInvalidSchemaError } from "@/shared/error";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { ColumnBuilder } from "./base";
import type { ColumnCodec } from "./shared/codec";
import { NonIndexableColumn } from "./shared/is-indexable";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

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
	readonly codec: ColumnCodec;
}

/** For custom types without a specific builder here. Like custom classes. */
export class CustomColumnBuilder<
	const TState extends CustomColumnState = CustomColumnState,
> extends ColumnBuilder<TState> {
	override readonly "~cfg": CustomColumnConfig;
	declare readonly "~state": TState;
	/**
	 * @internal
	 */
	declare readonly "~column": CustomColumn<string, string, TState>;

	constructor(codec: ColumnCodec) {
		super();

		this["~cfg"] = {
			codec,
		};
	}

	"~build"<
		TSelf extends CustomColumnBuilder<TState>,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): CustomColumn<TTableName, TKey, TSelf["~state"]> {
		return new CustomColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

export class CustomColumn<
		const TTableName extends string = string,
		TName extends string = string,
		TState extends CustomColumnState = CustomColumnState,
	>
	extends NonIndexableColumn<TTableName, TName, TState>
	implements KeyPathableColumn
{
	declare "~builder": CustomColumnBuilder<TState>;
	override "~cfg": CustomColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Costly;
	readonly "~type" = ColumnTypeEnum.Custom;

	constructor(table: Table, name: TName, config: CustomColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath<
		TSelf extends CustomColumn,
		TKeyPath extends GetIndexablePathsFromObject<this["~state"]["dbType"]>,
	>(this: TSelf, keyPath: TKeyPath): ColumnWithKeyPath<TSelf, TKeyPath> {
		if (!keyPath)
			throw createInvalidSchemaError("An empty keypath is disallowed");

		return { column: this, keyPath };
	}
}

type CustomColumnDefaultState<
	TInputType,
	TDbType extends AdapterCompatibleValue,
> = Satisfies<
	{
		isIndexable: false;
		inputType: TInputType;
		outputType: TInputType;
		dbType: TDbType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	CustomColumnState
>;

/**
 * Creates a custom column builder for arbitrary data.
 *
 * @param codec Defines how custom data should be converted into and from types compatible with the adapter. Useful for custom data types like user-defined classes.
 */
export const custom = <TType, TDbType extends AdapterCompatibleValue>(
	codec: ColumnCodec<TType, TDbType>,
): CustomColumnBuilder<CustomColumnDefaultState<TType, TDbType>> =>
	new CustomColumnBuilder(codec);
