/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone, getRandomUuid } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
	ColumnBuilderHelper_Factory,
	ColumnBuilderHelper_getSymbolName,
	ColumnBuilderHelper_State,
	ColumnBuilderHelper_Throw,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import {
	ColumnHelper_Config,
	ColumnHelper_Type,
} from "./shared/column-helpers";
import type {
	GeneratedColumn_Builder,
	GeneratedColumn_CanBeGenerated,
	GeneratedColumn_Config,
	GeneratedColumn_Generics,
	GeneratedColumn_Mode,
	GeneratedColumn_WithGenerated,
} from "./shared/generated";
import {
	GeneratedColumn_ERR_TEXT,
	GeneratedColumn_setMethod,
} from "./shared/generated";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";

interface StringColumnState extends GeneratedColumn_Generics {}

type DefaultStringColumnState = Satisfies<
	{
		other: {
			dbType: string;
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
			valueType: string;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: string;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: string;
			hasUpdateVal: false;
		};
		generated: false;
	},
	StringColumnState
>;

interface StringColumnBuilderConfig<
	TGenerics extends StringColumnState = StringColumnState,
> extends GeneratedColumn_Config<TGenerics> {}

const DEFAULT_STRING_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies StringColumnBuilderConfig;

type WithEnum<
	TBuilder extends _StringColumnBuilder,
	TValues extends readonly string[],
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		insertSurface: { valueType: TValues[number] };
		updateSurface: { valueType: TValues[number] };
		selectSurface: { valueType: TValues[number] };
	}
>;

const StringError = Symbol(ColumnBuilderHelper_getSymbolName("strErr"));
type StringError = typeof StringError;

class _StringColumnBuilder<
		const TGenerics extends StringColumnState = StringColumnState,
	>
	extends BaseColumnBuilder<TGenerics>
	implements GeneratedColumn_Builder
{
	/** @internal */
	readonly [StringError] = {
		enum: "🚨 Enum values must be a non-empty array of strings",
		generated: GeneratedColumn_ERR_TEXT,
	} as const;

	override readonly [ColumnBuilderHelper_Config]: StringColumnBuilderConfig;
	declare readonly [ColumnBuilderHelper_State]: TGenerics;

	[ColumnBuilderHelper_Type] = ColumnTypeEnum.String;

	constructor(
		config: StringColumnBuilderConfig = clone(
			DEFAULT_STRING_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this[ColumnBuilderHelper_Config] = config;
	}

	/** Narrow string type to a union of literal values. */
	enum<
		TSelf extends _StringColumnBuilder,
		const TValues extends ReadonlyArray<string>,
	>(this: TSelf, ...values: TValues): WithEnum<TSelf, TValues> {
		if (values.length === 0)
			this[ColumnBuilderHelper_Throw](this[StringError].enum);

		return this[ColumnBuilderHelper_Factory]<
			_StringColumnBuilder,
			Partial<StringColumnState>,
			StringColumnBuilderConfig
		>({
			validator: [(v) => values.includes(v) || `Invalid enum value: ${v}`],
		}) as never;
	}

	generated<
		TSelf extends _StringColumnBuilder,
		TMode extends GeneratedColumn_Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): true extends GeneratedColumn_CanBeGenerated<
		TSelf[ColumnBuilderHelper_State]
	>
		? GeneratedColumn_WithGenerated<TSelf, TMode>
		: TSelf[StringError]["generated"] {
		return GeneratedColumn_setMethod({
			builder: this,
			cb: getRandomUuid,
			err: this[StringError].generated,
			mode,
		});
	}

	[ColumnBuilderHelper_Build]<
		TSelf extends _StringColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): StringColumn<TKey, TSelf[ColumnBuilderHelper_State]> {
		return new StringColumn(table, key, this[ColumnBuilderHelper_Config]);
	}
}

export const StringColumnBuilder = () =>
	new _StringColumnBuilder<DefaultStringColumnState>();

export class StringColumn<
	const TName extends string,
	TState extends StringColumnState,
> extends BaseColumn<TName, TState> {
	override [ColumnHelper_Config]: StringColumnBuilderConfig<TState>;

	[ColumnHelper_Type] = ColumnTypeEnum.String;

	constructor(
		table: Table,
		name: TName,
		config: StringColumnBuilderConfig<TState>,
	) {
		super(table, name, config);
		this[ColumnHelper_Config] = config;
	}
}
