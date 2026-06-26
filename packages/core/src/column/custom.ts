/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import type {
	AdapterCompatibleValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import { BaseColumn, BaseColumnBuilder } from "./base";
import {
	type CodecColumnBuilderConfig,
	CodecColumnBuilderDefaultConfig,
} from "./shared/codec";
import { ColumnIndexTypeEnum } from "./shared/enum";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

type CustomColumnState = ColumnShape_BaseColumnState & {
	other: {
		dbType: AdapterCompatibleValue;
	};
};

type DefaultCustomColumnState<
	TType,
	TDbType extends AdapterCompatibleValue,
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
	TDbType extends AdapterCompatibleValue,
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
	type: { column: ColumnTypeEnum.Custom },
} as const satisfies CustomColumnBuilderConfig;

type WithTransform<
	TBuilder extends _CustomColumnBuilder,
	TType,
	TDbType extends AdapterCompatibleValue,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		dbType: TDbType;
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
		insertSurface: { valueType: TType };
	}
>;

type WithRegularIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		indexMeta: {
			isEnabled: true;
			isUnique: false;
			isPrimaryKey: false;
			name: TIdxName;
		};
	}
>;

type WithUniqueIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		indexMeta: {
			isEnabled: true;
			isUnique: true;
			isPrimaryKey: false;
			name: TIdxName;
		};
	}
>;

type WithPrimaryIndex<
	TBuilder extends BaseColumnBuilder,
	TIdxName extends string,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		indexMeta: {
			isEnabled: true;
			isUnique: true;
			isPrimaryKey: true;
			name: TIdxName;
		};
	}
>;

type CustomIndexArg<
	TName extends string = string,
	TDbType extends AdapterCompatibleValue = AdapterCompatibleValue,
> = {
	name?: TName;
	path: GetIndexablePathsFromObject<TDbType>;
	type: ColumnTypeEnum;
};

/** For custom types without a specific builder here. Like custom classes. */
class _CustomColumnBuilder<
	const TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumnBuilder<TGenerics> {
	override readonly "~cfg": CustomColumnBuilderConfig;
	declare readonly "~state": TGenerics;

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
		TDbType extends AdapterCompatibleValue = TSelf["~state"]["other"]["dbType"],
	>(
		this: TSelf,
		fn: CodecConfig<TSelf, TType, TDbType>["codec"],
	): WithTransform<TSelf, TType, TDbType> {
		if (!this["~isDefaultCodec"])
			this["~throw"]("A codec has already been set, and cannot be replaced.");

		const clonedConfig = _CustomColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.codec = fn;

		return this["~fact"](clonedConfig);
	}

	override index<
		TSelf extends _CustomColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithRegularIndex<TSelf, TIdxName>;

	override index<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithRegularIndex<TSelf, TIdxName>;

	override index(
		this: _CustomColumnBuilder,
		...idxArgs: readonly [CustomIndexArg, ...CustomIndexArg[]]
	) {
		const clonedConfig = _CustomColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Custom,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	override primary<
		TSelf extends _CustomColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithPrimaryIndex<TSelf, TIdxName>;

	override primary<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithPrimaryIndex<TSelf, TIdxName>;

	override primary(
		this: _CustomColumnBuilder,
		...idxArgs: readonly [CustomIndexArg, ...CustomIndexArg[]]
	) {
		const clonedConfig = _CustomColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Custom,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;
		clonedConfig.isNullable = false;

		return this["~fact"](clonedConfig);
	}

	override unique<
		TSelf extends _CustomColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...CustomIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithUniqueIndex<TSelf, TIdxName>;

	override unique<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithUniqueIndex<TSelf, TIdxName>;

	override unique(
		this: _CustomColumnBuilder,
		...idxArgs: readonly [CustomIndexArg, ...CustomIndexArg[]]
	) {
		const clonedConfig = _CustomColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Custom,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	"~build"<TSelf extends _CustomColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): CustomColumn<TKey, TSelf["~state"]> {
		return new CustomColumn(table, key, this["~cfg"]) as never;
	}

	get "~isDefaultCodec"(): boolean {
		const { fromDb: existingFromDb, toDb: existingToDb } = this["~cfg"].codec;
		const { fromDb: defaultFromDb, toDb: defaultToDb } =
			DEFAULT_CUSTOM_COLUMN_BUILDER_CONFIG.codec;

		// This reference check is alright since the cloning algo preserves function references
		return existingFromDb === defaultFromDb && existingToDb === defaultToDb;
	}
}

// TODO: Consider if it's better to force codecs in the constructor arg.
/** Please setup the transformations with `.codec()` since the default conversion relies on `JSON.stringify` / `JSON.parse`. */
export const CustomColumnBuilder = <
	TType,
	TDbType extends AdapterCompatibleValue,
>() => new _CustomColumnBuilder<DefaultCustomColumnState<TType, TDbType>>();

export class CustomColumn<
	TName extends string = string,
	TGenerics extends CustomColumnState = CustomColumnState,
> extends BaseColumn<TName, TGenerics> {
	override "~cfg": CustomColumnBuilderConfig<TGenerics>;

	constructor(
		table: Table,
		name: TName,
		config: CustomColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
