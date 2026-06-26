/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import type {
	AdapterCompatibleValue,
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnIndexTypeEnum } from "./shared/enum";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

type JsonColumnState = ColumnShape_BaseColumnState;

type DefaultJsonColumnState<
	TSchema extends AdapterJsonValue = AdapterJsonValue,
> = Satisfies<
	{
		other: {
			dbType: TSchema;
		};
		dbType: TSchema;
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: TSchema;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: TSchema;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: TSchema;
			hasUpdateVal: false;
		};
	},
	JsonColumnState
>;

type JsonColumnBuilderConfig<
	TGenerics extends JsonColumnState = JsonColumnState,
> = ColumnConfig_BaseColumnBuilder<TGenerics>;

const DEFAULT_JSON_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
	type: { column: ColumnTypeEnum.Bigint },
} as const satisfies JsonColumnBuilderConfig;

type InferStandardSchemaInput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<TSchema> extends AdapterJsonValue
		? StandardSchemaV1.InferInput<TSchema>
		: "🚨 Input schema is not a compatible JSON object.";

type InferStandardSchemaOutput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferOutput<TSchema> extends AdapterJsonValue
		? StandardSchemaV1.InferOutput<TSchema>
		: "🚨 Output schema is not a compatible JSON object.";

type WithStandardSchema<
	TBuilder extends _JsonColumnBuilder,
	TSchema extends StandardSchemaV1,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		other: {
			dbType: InferStandardSchemaOutput<TSchema>;
		};
		insertSurface: { valueType: InferStandardSchemaInput<TSchema> };
		selectSurface: { valueType: InferStandardSchemaOutput<TSchema> };
		updateSurface: { valueType: InferStandardSchemaInput<TSchema> };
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

type JsonIndexArg<
	TName extends string = string,
	TDbType extends AdapterCompatibleValue = AdapterCompatibleValue,
> = {
	name?: TName;
	path: GetIndexablePathsFromObject<TDbType>;
	type: ColumnTypeEnum;
};

class _JsonColumnBuilder<
	const TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly "~state": TGenerics;
	override readonly "~cfg": JsonColumnBuilderConfig;

	constructor(
		config: JsonColumnBuilderConfig = clone(DEFAULT_JSON_COLUMN_BUILDER_CONFIG),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Attach a standard schema to improve inference and validation (The schema's validation method is automatically called when needed).
	 *
	 * This standard schema should be provided by any compliant validator library like zod, valibot, arktype, etc, so you can just pass those directly.
	 */
	schema<
		TStandardSchema extends StandardSchemaV1,
		TSelf extends _JsonColumnBuilder,
	>(
		this: TSelf,
		schema: TStandardSchema,
	): WithStandardSchema<TSelf, TStandardSchema> {
		const clonedConfig = _JsonColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.validator = [
			async (val) => {
				const res = await schema["~standard"].validate(val);

				return "issues" in res ? res.issues?.join("\n\n") || false : true;
			},
		];

		return this["~fact"](clonedConfig);
	}

	override index<
		TSelf extends _JsonColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithRegularIndex<TSelf, TIdxName>;

	override index<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithRegularIndex<TSelf, TIdxName>;

	override index(
		this: _JsonColumnBuilder,
		...idxArgs: readonly [JsonIndexArg, ...JsonIndexArg[]]
	) {
		const clonedConfig = _JsonColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Json,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	override primary<
		TSelf extends _JsonColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithPrimaryIndex<TSelf, TIdxName>;

	override primary<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithPrimaryIndex<TSelf, TIdxName>;

	override primary(
		this: _JsonColumnBuilder,
		...idxArgs: readonly [JsonIndexArg, ...JsonIndexArg[]]
	) {
		const clonedConfig = _JsonColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Json,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;
		clonedConfig.isNullable = false;

		return this["~fact"](clonedConfig);
	}

	override unique<
		TSelf extends _JsonColumnBuilder,
		const TIdxName extends string = string,
	>(
		this: TSelf,
		...idxArgs: readonly [
			JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>,
			...JsonIndexArg<TIdxName, TSelf["~state"]["other"]["dbType"]>[],
		]
	): WithUniqueIndex<TSelf, TIdxName>;

	override unique<
		TSelf extends BaseColumnBuilder,
		const TIdxName extends string = string,
	>(this: TSelf, opts?: { name?: TIdxName }): WithUniqueIndex<TSelf, TIdxName>;

	override unique(
		this: _JsonColumnBuilder,
		...idxArgs: readonly [JsonIndexArg, ...JsonIndexArg[]]
	) {
		const clonedConfig = _JsonColumnBuilder["~clone"](this["~cfg"]);

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		clonedConfig.type = {
			column: ColumnTypeEnum.Json,
			nested: idxArgs.map((arg) => arg.type),
		};

		clonedConfig.idxs = (clonedConfig.idxs?.concat(idxsToAdd) ??
			idxsToAdd) as typeof clonedConfig.idxs;

		return this["~fact"](clonedConfig);
	}

	"~build"<TSelf extends _JsonColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): JsonColumn<TKey, TSelf["~state"]> {
		return new JsonColumn(table, key, this["~cfg"]);
	}
}

/**
 *
 * NOTE: The generic parameters are: Column Name (use `string` if the name isn't important), and the actual schema to respect.
 *
 */
export const JsonColumnBuilder = <TSchema extends AdapterJsonValue>() =>
	new _JsonColumnBuilder<DefaultJsonColumnState<TSchema>>();

export class JsonColumn<
	TName extends string = string,
	TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumn<TName, TGenerics> {
	override "~cfg": JsonColumnBuilderConfig<TGenerics>;

	constructor(
		table: Table,
		name: TName,
		config: JsonColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
