import type {
	AdapterCompatibleValue,
	AdapterJsonValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import {
	ColumnIndexTypeEnum,
	type PrimitiveLikeColumnType,
} from "./shared/enum";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface JsonColumnState extends ColumnState {}

interface JsonColumnConfig extends ColumnConfig {
	schema?: (val: unknown) => AdapterCompatibleValue;

	readonly type: {
		readonly column: typeof ColumnTypeEnum.Json;
		nested: ReadonlyArray<PrimitiveLikeColumnType>;
	};
}

type JsonIndexArg<TDbType> = {
	name?: string;
	path: GetIndexablePathsFromObject<TDbType>;
	type: PrimitiveLikeColumnType;
};

type JsonIndexArgs<TOutputType = unknown> = readonly [
	JsonIndexArg<TOutputType>,
	...JsonIndexArg<TOutputType>[],
];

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

	constructor() {
		super();

		this["~cfg"] = { type: { column: ColumnTypeEnum.Json, nested: [] } };
	}

	/** Attach a standard schema to improve inference and validation (The schema's validation method is automatically called when needed).
	 *
	 * This standard schema should be provided by any compliant validator library like zod, valibot, arktype, etc, so you can just pass those directly.
	 */
	schema<
		TSelf extends JsonColumnBuilder,
		TStandardSchema extends StandardSchemaV1,
	>(
		this: TSelf,
		schema: TStandardSchema,
	): PatchColumnBuilderState<
		TSelf,
		{
			inputType: InferStandardSchemaInput<TStandardSchema>;
			outputType: InferStandardSchemaOutput<TStandardSchema>;
		},
		JsonColumnState
	>;

	schema(schema: StandardSchemaV1) {
		this["~cfg"].schema = (val) => {
			const res = runSchemaValidation(val, schema);

			if ("value" in res) return res.value as AdapterCompatibleValue;

			this["~throw"]("Schema validation failed");

			// Will never execute but I have to make ts happy
			return "";
		};

		this["~cfg"].validators = (this["~cfg"].validators ?? []).concat((val) => {
			const res = runSchemaValidation(val, schema);

			return "issues" in res ? res.issues?.join("\n\n") || false : true;
		});

		return this;
	}

	override index<TSelf extends JsonColumnBuilder>(
		this: TSelf,
		...idxArgs: JsonIndexArgs<TSelf["~state"]["outputType"]>
	): TSelf;

	override index<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override index(...idxArgs: JsonIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	override primary<TSelf extends JsonColumnBuilder>(
		this: TSelf,
		...idxArgs: JsonIndexArgs<TSelf["~state"]["outputType"]>
	): TSelf;

	override primary<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override primary(...idxArgs: JsonIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	override unique<TSelf extends JsonColumnBuilder>(
		this: TSelf,
		...idxArgs: JsonIndexArgs<TSelf["~state"]["outputType"]>
	): TSelf;

	override unique<TSelf extends ColumnBuilder>(
		this: TSelf,
		opts?: { name?: string },
	): TSelf;

	override unique(...idxArgs: JsonIndexArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		this["~cfg"].type.nested = this["~cfg"].type.nested.concat(
			idxArgs.map((arg) => arg.type),
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	"~build"<TSelf extends JsonColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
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

/**
 *
 * NOTE: The generic parameters are: the actual schema to respect. Use `AdapterJsonValue` if the shape isn't important.
 *
 */
export const json = <TSchema extends AdapterJsonValue = AdapterJsonValue>() =>
	new JsonColumnBuilder<JsonColumnDefaultState<TSchema>>();

export class JsonColumn<
	TName extends string = string,
	TState extends JsonColumnState = JsonColumnState,
> extends Column<TName, TState> {
	override "~cfg": JsonColumnConfig;

	constructor(table: Table, name: TName, config: JsonColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
