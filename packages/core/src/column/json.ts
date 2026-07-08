import type {
	AdapterCompatibleValue,
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { createInvalidSchemaError } from "../shared/error";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type {
	ColumnWithKeyPath,
	GetRecordOfIndexablePathsAndTypes,
	KeyPathableColumn,
	KeyPathTypeRecord,
} from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface JsonColumnState extends ColumnState {}

interface JsonColumnConfig extends ColumnConfig {
	readonly keyPathTypes: KeyPathTypeRecord;

	schema?: (val: unknown) => AdapterCompatibleValue;

	readonly type: typeof ColumnTypeEnum.Json;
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
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: "Async schemas are not supported",
		});

	return res;
};

export class JsonColumnBuilder<
	const TState extends JsonColumnState = JsonColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": JsonColumnConfig;
	readonly "~column": JsonColumn<string, (typeof this)["~state"]>;

	constructor(keyPathTypes: KeyPathTypeRecord, schema?: StandardSchemaV1) {
		super();

		this["~cfg"] = { keyPathTypes, type: ColumnTypeEnum.Json };

		if (schema) {
			this["~cfg"].schema = (val) => {
				const res = runSchemaValidation(val, schema);

				if ("value" in res) return res.value as AdapterCompatibleValue;

				this["~throw"]("Schema validation failed");

				// Will never execute but I have to make ts happy
				return "";
			};

			this["~cfg"].validators = (this["~cfg"].validators ?? []).concat(
				(val) => {
					const res = runSchemaValidation(val, schema);

					return "issues" in res ? res.issues?.join("\n\n") || false : true;
				},
			);
		}
	}

	"~build"<TSelf extends JsonColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): JsonColumn<TKey, TSelf["~state"]> {
		return new JsonColumn(table, key, this["~cfg"]);
	}
}

type JsonColumnDefaultState<
	TSchema extends AdapterJsonValue = AdapterJsonValue,
> = Satisfies<
	{
		inputType: TSchema;
		outputType: TSchema;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	JsonColumnState
>;

/** NOTE: The generic parameters are: the actual schema to respect. Use `AdapterJsonValue` if the shape isn't important.
 *
 * @param keyPathTypes A record of key paths and their data types. Including this is only required if you intend to access it's key path on the column. *
 */
export function json<TType extends AdapterJsonValue>(): JsonColumnBuilder<
	JsonColumnDefaultState<TType>
>;

export function json<TType extends AdapterJsonValue>(
	keyPathTypes: Partial<GetRecordOfIndexablePathsAndTypes<TType>>,
): JsonColumnBuilder<JsonColumnDefaultState<TType>>;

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

export function json<TSchema extends StandardSchemaV1>(
	schema: TSchema,
	keyPathTypes: Partial<
		GetRecordOfIndexablePathsAndTypes<InferStandardSchemaOutput<TSchema>>
	>,
): PatchColumnBuilderState<
	JsonColumnBuilder<JsonColumnDefaultState>,
	{
		inputType: InferStandardSchemaInput<TSchema>;
		outputType: InferStandardSchemaOutput<TSchema>;
	},
	JsonColumnState
>;

export function json(
	schemaOrKeyPathTypes?: StandardSchemaV1 | KeyPathTypeRecord,
	keyPathTypesIfSchemaIsPresent?: KeyPathTypeRecord,
): JsonColumnBuilder<JsonColumnDefaultState> {
	if (!schemaOrKeyPathTypes) return new JsonColumnBuilder({});

	const isFirstArgStandardSchema =
		typeof schemaOrKeyPathTypes?.["~standard"] === "object";

	if (isFirstArgStandardSchema)
		return new JsonColumnBuilder(
			keyPathTypesIfSchemaIsPresent ?? {},
			schemaOrKeyPathTypes as StandardSchemaV1,
		);

	return new JsonColumnBuilder(schemaOrKeyPathTypes as KeyPathTypeRecord);
}
export namespace json {
	export const type = ColumnTypeEnum.Json;
}

export class JsonColumn<
		TName extends string = string,
		TState extends JsonColumnState = JsonColumnState,
	>
	extends Column<TName, TState>
	implements KeyPathableColumn
{
	override "~cfg": JsonColumnConfig;

	constructor(table: string, name: TName, config: JsonColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(
		keyPath: GetIndexablePathsFromObject<TState["outputType"]>,
	): ColumnWithKeyPath {
		const type = this["~cfg"].keyPathTypes[keyPath];

		if (!type)
			throw createInvalidSchemaError(
				`Unsupported key path. Got '${keyPath}'. Ensure to include the right type for this keypath in 'json()'`,
			);

		return { column: this, keyPath: keyPath, type };
	}
}
