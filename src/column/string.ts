import { ColumnTypeEnum } from "@/shared/column";
import { createInvalidSchemaError } from "@/shared/error";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { getRandomUuid, getValueTypeName } from "../shared/util";
import { ColumnBuilder } from "./base";
import { ColumnWithLength } from "./shared/column-with-length-key-path";
import {
	type ApplyGeneratedStateToColumnBuilder,
	applyGeneratedStateToColumnBuilder,
	GENERATED_COLUMN_BUILDER_ERR_TEXT,
	type GeneratedColumnBuilder,
	type GeneratedColumnConfig,
	type GeneratedColumnMode,
	type GeneratedColumnState,
} from "./shared/generated";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnValidator } from "./shared/types/column-config";

interface StringColumnState extends GeneratedColumnState {}

interface StringColumnConfig extends GeneratedColumnConfig {}

const DEFAULT_STRING_VALIDATOR = [
	(v: unknown) =>
		typeof v === "string" ||
		`Expected a string. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

export class StringColumnBuilder<
		const TState extends StringColumnState = StringColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": StringColumnConfig;
	readonly "~column": StringColumn<string, string, TState>;

	constructor() {
		super();
		this["~cfg"] = { validators: DEFAULT_STRING_VALIDATOR };
	}

	/** Narrow string type to a union of literal values. */
	enum<
		TSelf extends StringColumnBuilder,
		const TValues extends ReadonlyArray<string>,
	>(
		this: TSelf,
		...values: TValues
	): PatchColumnBuilderState<
		TSelf,
		{ inputType: TValues[number]; outputType: TValues[number] },
		StringColumnState
	>;

	enum(...values: ReadonlyArray<string>) {
		if (values.length === 0)
			throw createInvalidSchemaError("Enum values must be a non-empty array");

		this["~cfg"].validators = (this["~cfg"].validators ?? []).concat(
			(v) =>
				(typeof v === "string" && values.includes(v)) ||
				`Expected enum value from "${values.join(", ")}" Got: ${v}`,
		);

		return this;
	}

	generated<
		TSelf extends StringColumnBuilder,
		TMode extends GeneratedColumnMode = "insert",
	>(
		this: TSelf,
		mode?: TMode,
	): ApplyGeneratedStateToColumnBuilder<TSelf, TMode>;
	generated(mode?: GeneratedColumnMode) {
		return applyGeneratedStateToColumnBuilder({
			builder: this,
			cb: getRandomUuid,
			err: GENERATED_COLUMN_BUILDER_ERR_TEXT,
			mode,
		});
	}

	"~build"<
		TSelf extends StringColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): StringColumn<TTableName, TKey, TSelf["~state"]> {
		return new StringColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

type StringColumnDefaultState = Satisfies<
	{
		isIndexable: true;
		inputType: string;
		outputType: string;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	StringColumnState
>;

export class StringColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends StringColumnState = StringColumnState,
> extends ColumnWithLength<TTableName, TName, TState> {
	declare "~builder": StringColumnBuilder<TState>;
	override "~cfg": StringColumnConfig;
	readonly "~type" = ColumnTypeEnum.String;

	constructor(table: Table, name: TName, config: StringColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

/** Creates a string column builder. */
export const string = () => new StringColumnBuilder<StringColumnDefaultState>();
