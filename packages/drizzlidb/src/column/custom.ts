/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { IdbTypeCompatible } from "../shared/types/idb";
/* IdbType moved to top-level exports in shared/types/idb.ts */
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import { BaseColumn, BaseColumnBuilder } from "./base";
import {
	type CodecColumnBuilderConfig,
	CodecColumnBuilderDefaultConfig,
} from "./shared/codec";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	ColumnBuilderHelper_Factory,
	ColumnBuilderHelper_getSymbolName,
	ColumnBuilderHelper_State,
	ColumnBuilderHelper_Throw,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import {
	ColumnHelper_Config,
	ColumnHelper_Type,
} from "./shared/column-helpers";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

const CustomError = Symbol(ColumnBuilderHelper_getSymbolName("customErr"));

interface CustomColumnState extends ColumnShape_BaseColumnState {
	other: {
		dbType: IdbTypeCompatible;
	};
}

type DefaultCustomColumnState<
	TType,
	TDbType extends IdbTypeCompatible,
> = Satisfies<
	{
		other: {
			dbType: TDbType;
		};
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: TType;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: TType;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: TType;
			hasUpdateVal: false;
		};
		dbType: TDbType;
	},
	CustomColumnState
>;

type CodecConfig<
	TSelf extends _CustomColumnBuilder,
	TType,
	TDbType extends IdbTypeCompatible,
> = CustomColumnBuilderConfig<{
	other: {
		dbType: TDbType;
	};
	indexMeta: TSelf[ColumnBuilderHelper_State]["indexMeta"];
	selectSurface: {
		nullable: TSelf[ColumnBuilderHelper_State]["selectSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper_State]["selectSurface"]["presence"];
		valueType: TType;
	};
	updateSurface: {
		nullable: TSelf[ColumnBuilderHelper_State]["updateSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper_State]["updateSurface"]["presence"];
		valueType: TType;
		hasUpdateVal: false;
	};
	insertSurface: {
		nullable: TSelf[ColumnBuilderHelper_State]["insertSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper_State]["insertSurface"]["presence"];
		valueType: TType;
	};
}>;

interface CustomColumnBuilderConfig<
	TGenerics extends CustomColumnState = CustomColumnState,
> extends CodecColumnBuilderConfig<TGenerics> {}

const DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG = {
	...CodecColumnBuilderDefaultConfig,
} as const satisfies CustomColumnBuilderConfig;

type WithTransform<
	TBuilder extends _CustomColumnBuilder,
	TType,
	TDbType extends IdbTypeCompatible,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		dbType: TDbType;
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
		insertSurface: { valueType: TType };
	}
>;

/** For custom types without a specific builder here. Like custom classes. */
class _CustomColumnBuilder<
	const TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumnBuilder<TGenerics> {
	override readonly [ColumnBuilderHelper_Config]: CustomColumnBuilderConfig;
	declare readonly [ColumnBuilderHelper_State]: TGenerics;

	[ColumnBuilderHelper_Type] = ColumnTypeEnum.Custom;

	readonly [CustomError] = {
		codec: "🚨 A codec has already been set, and cannot be replaced.",
	} as const;

	constructor(
		config: CustomColumnBuilderConfig = clone(
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this[ColumnBuilderHelper_Config] = config;
	}

	/** Defines how custom data should be converted into and from types compatible with IndexedDB.
	 *
	 * Valuable for custom classes and anything else that cannot be natively represented in indexedDB.
	 */
	codec<
		TSelf extends _CustomColumnBuilder,
		TType = TSelf[ColumnBuilderHelper_State]["selectSurface"]["valueType"],
		TDbType extends
			IdbTypeCompatible = TSelf[ColumnBuilderHelper_State]["other"]["dbType"],
	>(
		this: TSelf,
		fn: CodecConfig<TSelf, TType, TDbType>["codec"],
	): WithTransform<TSelf, TType, TDbType> {
		if (
			this[ColumnBuilderHelper_Config].codec !==
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG.codec
		)
			this[ColumnBuilderHelper_Throw](this[CustomError].codec);

		return this[ColumnBuilderHelper_Factory]<
			_CustomColumnBuilder,
			TGenerics,
			CodecConfig<_CustomColumnBuilder, TType, TDbType>
		>({
			codec: fn,
		}) as never;
	}

	[ColumnBuilderHelper_Build]<
		TSelf extends _CustomColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): CustomColumn<TKey, TSelf[ColumnBuilderHelper_State]> {
		return new CustomColumn(
			table,
			key,
			this[ColumnBuilderHelper_Config],
		) as never;
	}
}

// TODO: Consider if it's better to force codecs in the constructor arg.
/** Please setup the transformations with `.codec()` since the default conversion relies on `JSON.stringify` / `JSON.parse`. */
export const CustomColumnBuilder = <
	TType,
	TDbType extends IdbTypeCompatible,
>() => new _CustomColumnBuilder<DefaultCustomColumnState<TType, TDbType>>();

export class CustomColumn<
	TName extends string = string,
	TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper_Config]: CustomColumnBuilderConfig<TGenerics>;

	[ColumnHelper_Type] = ColumnTypeEnum.Custom;

	constructor(
		table: Table,
		name: TName,
		config: CustomColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper_Config] = config;
	}
}
