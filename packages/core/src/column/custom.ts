import type {
	AdapterCompatibleValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import type { PrimitiveLikeColumnType } from "./shared/enum";
import type { ColumnAndKeyPath, ColumnWithPathMethod } from "./shared/keypath";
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
	readonly codec: CustomColumnBuilderCodecProp;
	readonly type: typeof ColumnTypeEnum.Custom;
}

/** For custom types without a specific builder here. Like custom classes. */
export class CustomColumnBuilder<
	const TState extends CustomColumnState = CustomColumnState,
> extends ColumnBuilder<TState> {
	override readonly "~cfg": CustomColumnConfig;
	declare readonly "~state": TState;
	readonly "~column": CustomColumn;

	constructor(codec: CustomColumnBuilderCodecProp) {
		super();

		this["~cfg"] = {
			codec,
			type: ColumnTypeEnum.Custom,
		};
	}

	"~build"<TSelf extends CustomColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): CustomColumn<TKey, TSelf["~state"]> {
		return new CustomColumn(table, key, this["~cfg"]);
	}
}

export class CustomColumn<
		TName extends string = string,
		TState extends CustomColumnState = CustomColumnState,
	>
	extends Column<TName, TState>
	implements ColumnWithPathMethod
{
	override "~cfg": CustomColumnConfig;

	constructor(table: Table, name: TName, config: CustomColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	path(
		keyPath: GetIndexablePathsFromObject<TState["dbType"]>,
	): ColumnAndKeyPath {
		return { column: this, path: keyPath };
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

/**
 *
 * @param codec Defines how custom data should be converted into and from types compatible with the adapter. Useful for custom data types like user-defined classes.
 */
export function custom<TType, TDbType extends AdapterCompatibleValue>(
	codec: CustomColumnBuilderCodecProp<TType, TDbType>,
): CustomColumnBuilder<CustomColumnDefaultState<TType, TDbType>> {
	return new CustomColumnBuilder(codec);
}
export namespace custom {
	export const type = ColumnTypeEnum.Custom;
}
