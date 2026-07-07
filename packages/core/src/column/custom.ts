import type {
	AdapterCompatibleValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import { createInvalidSchemaError } from "../shared/error";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type {
	ColumnWithKeyPath,
	GetRecordOfIndexablePathsAndTypes,
	KeyPathableColumn,
	KeyPathTypeRecord,
} from "./shared/keypath";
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
	readonly keyPathTypes: KeyPathTypeRecord;
	readonly type: typeof ColumnTypeEnum.Custom;
}

/** For custom types without a specific builder here. Like custom classes. */
export class CustomColumnBuilder<
	const TState extends CustomColumnState = CustomColumnState,
> extends ColumnBuilder<TState> {
	override readonly "~cfg": CustomColumnConfig;
	declare readonly "~state": TState;
	readonly "~column": CustomColumn<string, (typeof this)["~state"]>;

	constructor(
		codec: CustomColumnBuilderCodecProp,
		keyPathTypes: KeyPathTypeRecord,
	) {
		super();

		this["~cfg"] = {
			codec,
			keyPathTypes,
			type: ColumnTypeEnum.Custom,
		};
	}

	"~build"<TSelf extends CustomColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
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
	implements KeyPathableColumn
{
	override "~cfg": CustomColumnConfig;

	constructor(table: string, name: TName, config: CustomColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(
		keyPath: GetIndexablePathsFromObject<TState["dbType"]>,
	): ColumnWithKeyPath {
		const type = this["~cfg"].keyPathTypes[keyPath];

		if (!type)
			throw createInvalidSchemaError(
				`Unsupported key path. Got '${keyPath}'. Ensure to include the right type for this keypath in 'custom()'`,
			);

		return { column: this, keyPath: keyPath, type };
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
 * @param keyPathTypes A record of key paths and their data types. Including this is only required if you intend to access it's key path on the column.
 */
export function custom<TType, TDbType extends AdapterCompatibleValue>(
	codec: CustomColumnBuilderCodecProp<TType, TDbType>,
	keyPathTypes: Partial<GetRecordOfIndexablePathsAndTypes<TDbType>> = {},
): CustomColumnBuilder<CustomColumnDefaultState<TType, TDbType>> {
	return new CustomColumnBuilder(codec, keyPathTypes);
}
export namespace custom {
	export const type = ColumnTypeEnum.Custom;
}
