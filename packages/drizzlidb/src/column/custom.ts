/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { IndexedDbType } from "../shared/types/idb";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import { BaseColumn, BaseColumnBuilder } from "./base";
import { CodecColumnBuilderUtil } from "./shared/codec";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

const CustomError = Symbol(ColumnBuilderHelper.getSymbolName("customErr"));

interface CustomColumnState extends SharedColumnTypeUtil.Shape.BaseColumnState {
	other: {
		dbType: IndexedDbType.Compatible;
	};
}

type DefaultCustomColumnState<
	TType,
	TDbType extends IndexedDbType.Compatible,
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
	TDbType extends IndexedDbType.Compatible,
> = CustomColumnBuilderConfig<{
	other: {
		dbType: TDbType;
	};
	indexMeta: TSelf[ColumnBuilderHelper.State]["indexMeta"];
	selectSurface: {
		nullable: TSelf[ColumnBuilderHelper.State]["selectSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper.State]["selectSurface"]["presence"];
		valueType: TType;
	};
	updateSurface: {
		nullable: TSelf[ColumnBuilderHelper.State]["updateSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper.State]["updateSurface"]["presence"];
		valueType: TType;
		hasUpdateVal: false;
	};
	insertSurface: {
		nullable: TSelf[ColumnBuilderHelper.State]["insertSurface"]["nullable"];
		presence: TSelf[ColumnBuilderHelper.State]["insertSurface"]["presence"];
		valueType: TType;
	};
}>;

interface CustomColumnBuilderConfig<
	TGenerics extends CustomColumnState = CustomColumnState,
> extends CodecColumnBuilderUtil.Config<TGenerics> {}

const DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG = {
	...CodecColumnBuilderUtil.DefaultConfig,
} as const satisfies CustomColumnBuilderConfig;

type WithTransform<
	TBuilder extends _CustomColumnBuilder,
	TType,
	TDbType extends IndexedDbType.Compatible,
> = SharedColumnTypeUtil.Mutate.WithPatch<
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
	const TName extends string = string,
	const TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumnBuilder<TName, TGenerics> {
	override readonly [ColumnBuilderHelper.Config]: CustomColumnBuilderConfig;
	declare readonly [ColumnBuilderHelper.State]: TGenerics;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Custom;

	readonly [CustomError] = {
		codec: "🚨 A codec has already been set, and cannot be replaced.",
	} as const;

	constructor(
		name?: TName,
		config: CustomColumnBuilderConfig = clone(
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}

	/** Defines how custom data should be converted into and from types compatible with IndexedDB.
	 *
	 * Valuable for custom classes and anything else that cannot be natively represented in indexedDB.
	 */
	codec<
		TSelf extends _CustomColumnBuilder,
		TType = TSelf[ColumnBuilderHelper.State]["selectSurface"]["valueType"],
		TDbType extends
			IndexedDbType.Compatible = TSelf[ColumnBuilderHelper.State]["other"]["dbType"],
	>(
		this: TSelf,
		fn: CodecConfig<TSelf, TType, TDbType>["codec"],
	): WithTransform<TSelf, TType, TDbType> {
		if (
			this[ColumnBuilderHelper.Config].codec !==
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG.codec
		)
			this[ColumnBuilderHelper.Throw](this[CustomError].codec);

		return this[ColumnBuilderHelper.Factory]<
			_CustomColumnBuilder,
			TGenerics,
			CodecConfig<_CustomColumnBuilder, TType, TDbType>
		>({
			codec: fn,
		}) as never;
	}

	[ColumnBuilderHelper.Build]<
		TSelf extends _CustomColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): CustomColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new CustomColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

// TODO: Consider if it's better to force codecs in the constructor arg.
/** Please setup the transformations with `.codec()` since the default conversion relies on `JSON.stringify` / `JSON.parse`. */
export const CustomColumnBuilder = <
	const TName extends string,
	TType,
	TDbType extends IndexedDbType.Compatible,
>(
	name?: TName,
) =>
	new _CustomColumnBuilder<TName, DefaultCustomColumnState<TType, TDbType>>(
		name,
	);

export class CustomColumn<
	TName extends string = string,
	TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: CustomColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Custom;

	constructor(name: TName, config: CustomColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
