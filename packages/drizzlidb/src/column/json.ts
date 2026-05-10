/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ColumnTypeEnum } from "../shared/column";
import type { IndexedDbType } from "../shared/types/idb";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

interface JsonColumnState extends SharedColumnTypeUtil.Shape.BaseColumnState {}

type DefaultJsonColumnState<
	TSchema extends IndexedDbType.Json = IndexedDbType.Json,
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

interface JsonColumnBuilderConfig<
	TGenerics extends JsonColumnState = JsonColumnState,
> extends SharedColumnTypeUtil.Config.BaseColumnBuilder<TGenerics> {}

const DEFAULT_JSON_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies JsonColumnBuilderConfig;

type InferStandardSchemaInput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<TSchema> extends IndexedDbType.Json
		? StandardSchemaV1.InferInput<TSchema>
		: "🚨 Input schema is not a compatible JSON object.";

type InferStandardSchemaOutput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferOutput<TSchema> extends IndexedDbType.Json
		? StandardSchemaV1.InferOutput<TSchema>
		: "🚨 Output schema is not a compatible JSON object.";

type WithStandardSchema<
	TBuilder extends _JsonColumnBuilder,
	TSchema extends StandardSchemaV1,
> = SharedColumnTypeUtil.Mutate.WithPatch<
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

/** TODO: add standard schema support */
class _JsonColumnBuilder<
	const TName extends string = string,
	const TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumnBuilder<TName, TGenerics> {
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: JsonColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Json;

	constructor(
		name?: TName,
		config: JsonColumnBuilderConfig = clone(DEFAULT_JSON_COLUMN_BUILDER_CONFIG),
	) {
		super(name, config);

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
		key: TKey,
	): JsonColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new JsonColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

/**
 *
 * NOTE: The generic parameters are: Column Name (use `string` if the name isn't important), and the actual schema to respect.
 *
 */
export const JsonColumnBuilder = <
	const TName extends string,
	TSchema extends IndexedDbType.Json,
>(
	name?: TName,
) => new _JsonColumnBuilder<TName, DefaultJsonColumnState<TSchema>>(name);

export class JsonColumn<
	TName extends string = string,
	TGenerics extends JsonColumnState = JsonColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: JsonColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Json;

	constructor(name: TName, config: JsonColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
