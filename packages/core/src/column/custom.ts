/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import type { AdapterValueCompatible } from "repo/column/../../../adapter/shared/types/adapter";
import { BaseColumn, BaseColumnBuilder } from "repo/column/base";
import {
	type CodecColumnBuilderConfig,
	CodecColumnBuilderDefaultConfig,
} from "repo/column/shared/codec";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
/* IdbType moved to top-level exports in shared/types/idb.ts */
import type { Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

const CustomError = "~customErr" as const;

type CustomColumnState = ColumnShape_BaseColumnState & {
	other: {
		dbType: AdapterValueCompatible;
	};
};

type DefaultCustomColumnState<
	TType,
	TDbType extends AdapterValueCompatible,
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
	TDbType extends AdapterValueCompatible,
> = CustomColumnBuilderConfig<{
	other: {
		dbType: TDbType;
	};
	indexMeta: TSelf["~state"]["indexMeta"];
	selectSurface: {
		nullable: TSelf["~state"]["selectSurface"]["nullable"];
		presence: TSelf["~state"]["selectSurface"]["presence"];
		valueType: TType;
	};
	updateSurface: {
		nullable: TSelf["~state"]["updateSurface"]["nullable"];
		presence: TSelf["~state"]["updateSurface"]["presence"];
		valueType: TType;
		hasUpdateVal: false;
	};
	insertSurface: {
		nullable: TSelf["~state"]["insertSurface"]["nullable"];
		presence: TSelf["~state"]["insertSurface"]["presence"];
		valueType: TType;
	};
}>;

type CustomColumnBuilderConfig<
	TGenerics extends CustomColumnState = CustomColumnState,
> = CodecColumnBuilderConfig<TGenerics>;

const DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG = {
	...CodecColumnBuilderDefaultConfig,
} as const satisfies CustomColumnBuilderConfig;

type WithTransform<
	TBuilder extends _CustomColumnBuilder,
	TType,
	TDbType extends AdapterValueCompatible,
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
	override readonly ["~cfg"]: CustomColumnBuilderConfig;
	declare readonly ["~state"]: TGenerics;

	["~type"] = ColumnTypeEnum.Custom;

	readonly [CustomError] = {
		codec: "🚨 A codec has already been set, and cannot be replaced.",
	} as const;

	constructor(
		config: CustomColumnBuilderConfig = clone(
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Defines how custom data should be converted into and from types compatible with IndexedDB.
	 *
	 * Valuable for custom classes and anything else that cannot be natively represented in indexedDB.
	 */
	codec<
		TSelf extends _CustomColumnBuilder,
		TType = TSelf["~state"]["selectSurface"]["valueType"],
		TDbType extends AdapterValueCompatible = TSelf["~state"]["other"]["dbType"],
	>(
		this: TSelf,
		fn: CodecConfig<TSelf, TType, TDbType>["codec"],
	): WithTransform<TSelf, TType, TDbType> {
		if (this["~cfg"].codec !== DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG.codec)
			this["~throw"](this[CustomError].codec);

		return this["~fact"]<
			_CustomColumnBuilder,
			TGenerics,
			CodecConfig<_CustomColumnBuilder, TType, TDbType>
		>({
			codec: fn,
		}) as never;
	}

	["~build"]<TSelf extends _CustomColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): CustomColumn<TKey, TSelf["~state"]> {
		return new CustomColumn(table, key, this["~cfg"]) as never;
	}
}

// TODO: Consider if it's better to force codecs in the constructor arg.
/** Please setup the transformations with `.codec()` since the default conversion relies on `JSON.stringify` / `JSON.parse`. */
export const CustomColumnBuilder = <
	TType,
	TDbType extends AdapterValueCompatible,
>() => new _CustomColumnBuilder<DefaultCustomColumnState<TType, TDbType>>();

export class CustomColumn<
	TName extends string = string,
	TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: CustomColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Custom;

	constructor(
		table: Table,
		name: TName,
		config: CustomColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
