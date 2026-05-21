/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ColumnTypeEnum } from "../shared/column";
import type { IdbType } from "../shared/types/idb";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnMutate } from "./shared/types/column-mutate";
import type { ColumnShape } from "./shared/types/column-shape";

interface JsonColumnState extends ColumnShape.BaseColumnState {}

type DefaultJsonColumnState<TSchema extends IdbType.Json = IdbType.Json> =
	Satisfies<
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

interface JsonColumnBuilderConfig<
	TGenerics extends JsonColumnState = JsonColumnState,
> extends ColumnConfig.BaseColumnBuilder<TGenerics> {}

const DEFAULT_JSON_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies JsonColumnBuilderConfig;

type InferStandardSchemaInput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<TSchema> extends IdbType.Json
		? StandardSchemaV1.InferInput<TSchema>
		: "🚨 Input schema is not a compatible JSON object.";

type InferStandardSchemaOutput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferOutput<TSchema> extends IdbType.Json
		? StandardSchemaV1.InferOutput<TSchema>
		: "🚨 Output schema is not a compatible JSON object.";

type WithStandardSchema<
	TBuilder extends _JsonColumnBuilder,
	TSchema extends StandardSchemaV1,
> = ColumnMutate.WithPatch<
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

export class _JsonColumnBuilder<
	const TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: JsonColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Json;

	constructor(
		config: JsonColumnBuilderConfig = clone(DEFAULT_JSON_COLUMN_BUILDER_CONFIG),
	) {
		super(config);

		this[ColumnBuilderHelper.Config] = config;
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
		return this[ColumnBuilderHelper.Factory]<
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

	[ColumnBuilderHelper.Build]<
		TSelf extends _JsonColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): JsonColumn<TKey, TSelf[ColumnBuilderHelper.State]> {
		return new JsonColumn(
			table,
			key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

/**
 *
 * NOTE: The generic parameters are: Column Name (use `string` if the name isn't important), and the actual schema to respect.
 *
 */
export const JsonColumnBuilder = <TSchema extends IdbType.Json>() =>
	new _JsonColumnBuilder<DefaultJsonColumnState<TSchema>>();

export class JsonColumn<
	TName extends string = string,
	TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: JsonColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Json;

	constructor(
		table: Table,
		name: TName,
		config: JsonColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper.Config] = config;
	}
}
