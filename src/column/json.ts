import type { StandardSchemaV1 } from "@standard-schema/spec";
import type {
	AdapterCompatibleValue,
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@/adapter/shared";
import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import type { Table } from "@/table";
import { createInvalidSchemaError } from "../shared/error";
import type { Satisfies } from "../shared/types/util";
import { ColumnBuilder } from "./base";
import { NonIndexableColumn } from "./shared/is-indexable";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface JsonColumnState extends ColumnState {}

interface JsonColumnConfig extends ColumnConfig {
	/** Useful for scenarios where the input and output types are different, so given inputs need to be converted. */
	schema?: (val: unknown) => AdapterCompatibleValue;
}

type InferStandardSchemaInput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<TSchema> extends AdapterJsonValue
		? StandardSchemaV1.InferInput<TSchema>
		: "🚨 Input schema is not a compatible JSON object.";

type InferStandardSchemaOutput<TSchema extends StandardSchemaV1> =
	StandardSchemaV1.InferOutput<TSchema> extends AdapterJsonValue
		? StandardSchemaV1.InferOutput<TSchema>
		: "🚨 Output schema is not a compatible JSON object.";

const runSchemaValidation = (
	data: unknown,
	schema: StandardSchemaV1,
): StandardSchemaV1.Result<unknown> => {
	const res = schema["~standard"].validate(data);

	if (res instanceof Promise)
		throw createInvalidSchemaError("Async schemas are not supported");

	return res;
};

export class JsonColumnBuilder<
	const TState extends JsonColumnState = JsonColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": JsonColumnConfig = {};
	/**
	 * @internal
	 */
	declare readonly "~column": JsonColumn<string, string, TState>;

	constructor(schema?: StandardSchemaV1) {
		super();

		if (schema) {
			this["~cfg"] = {
				...this["~cfg"],
				schema: (val) => {
					const res = runSchemaValidation(val, schema);

					if ("value" in res) return res.value as AdapterCompatibleValue;

					throw createInvalidSchemaError("Schema validation failed");
				},
				validators: [
					(val) => {
						const res = runSchemaValidation(val, schema);

						return "issues" in res ? res.issues?.join("\n\n") || false : true;
					},
				],
			};
		}
	}

	"~build"<
		TSelf extends JsonColumnBuilder<TState>,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): JsonColumn<TTableName, TKey, TSelf["~state"]> {
		return new JsonColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

type JsonColumnDefaultState<
	TSchema extends AdapterJsonValue = AdapterJsonValue,
> = Satisfies<
	{
		isIndexable: false;
		inputType: TSchema;
		outputType: TSchema;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	JsonColumnState
>;

export function json<TType extends AdapterJsonValue>(): JsonColumnBuilder<
	JsonColumnDefaultState<TType>
>;
export function json<TSchema extends StandardSchemaV1>(
	schema: TSchema,
): PatchColumnBuilderState<
	JsonColumnBuilder<JsonColumnDefaultState>,
	{
		inputType: InferStandardSchemaInput<TSchema>;
		outputType: InferStandardSchemaOutput<TSchema>;
	},
	JsonColumnState
>;
export function json(
	schema?: StandardSchemaV1,
): JsonColumnBuilder<JsonColumnDefaultState> {
	return new JsonColumnBuilder(schema);
}

export class JsonColumn<
		const TTableName extends string = string,
		TName extends string = string,
		TState extends JsonColumnState = JsonColumnState,
	>
	extends NonIndexableColumn<TTableName, TName, TState>
	implements KeyPathableColumn
{
	declare "~builder": JsonColumnBuilder<TState>;
	override "~cfg": JsonColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Costly;
	readonly "~type" = ColumnTypeEnum.Json;

	constructor(table: Table, name: TName, config: JsonColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath<
		TSelf extends JsonColumn,
		TKeyPath extends GetIndexablePathsFromObject<this["~state"]["outputType"]>,
	>(this: TSelf, keyPath: TKeyPath): ColumnWithKeyPath<TSelf, TKeyPath> {
		if (!keyPath)
			throw createInvalidSchemaError("An empty keypath is disallowed");

		return { column: this, keyPath };
	}
}
