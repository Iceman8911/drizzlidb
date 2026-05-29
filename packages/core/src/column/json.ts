/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { AdapterValueJson } from "repo/column/../../../adapter/shared/types/adapter";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "repo/column/base";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
import type { Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

type JsonColumnState = ColumnShape_BaseColumnState;

type DefaultJsonColumnState<
	TSchema extends AdapterValueJson = AdapterValueJson,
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
} as const satisfies JsonColumnBuilderConfig;

type InferStandardSchemaInput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<TSchema> extends AdapterValueJson
		? StandardSchemaV1.InferInput<TSchema>
		: "🚨 Input schema is not a compatible JSON object.";

type InferStandardSchemaOutput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferOutput<TSchema> extends AdapterValueJson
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

class _JsonColumnBuilder<
	const TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly ["~state"]: TGenerics;
	override readonly ["~cfg"]: JsonColumnBuilderConfig;

	["~type"] = ColumnTypeEnum.Json;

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
		return this["~fact"]<
			_JsonColumnBuilder,
			Partial<JsonColumnState>,
			JsonColumnBuilderConfig
		>({
			validator: [
				async (val) => {
					const res = await schema["~standard"].validate(val);

					return "issues" in res ? res.issues?.join("\n\n") || false : true;
				},
			],
		}) as never;
	}

	["~build"]<TSelf extends _JsonColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): JsonColumn<TKey, TSelf["~state"]> {
		return new JsonColumn(table, key, this["~cfg"]) as never;
	}
}

/**
 *
 * NOTE: The generic parameters are: Column Name (use `string` if the name isn't important), and the actual schema to respect.
 *
 */
export const JsonColumnBuilder = <TSchema extends AdapterValueJson>() =>
	new _JsonColumnBuilder<DefaultJsonColumnState<TSchema>>();

export class JsonColumn<
	TName extends string = string,
	TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: JsonColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Json;

	constructor(
		table: Table,
		name: TName,
		config: JsonColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
