/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone, getRandomUuid } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import { GeneratedColumnBuilderUtil } from "./shared/generated";
import type { SharedColumnTypeUtil } from "./shared/types";

interface StringColumnState extends GeneratedColumnBuilderUtil.Generics {}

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
> extends GeneratedColumnBuilderUtil.Config<TGenerics> {}

const DEFAULT_STRING_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies StringColumnBuilderConfig;

type WithEnum<
	TBuilder extends _StringColumnBuilder,
	TValues extends readonly string[],
> = SharedColumnTypeUtil.Mutate.WithPatch<
	TBuilder,
	{
		insertSurface: { valueType: TValues[number] };
		updateSurface: { valueType: TValues[number] };
		selectSurface: { valueType: TValues[number] };
	}
>;

const StringError = Symbol(ColumnBuilderHelper.getSymbolName("strErr"));
type StringError = typeof StringError;

class _StringColumnBuilder<
		const TName extends string = string,
		const TGenerics extends StringColumnState = StringColumnState,
	>
	extends BaseColumnBuilder<TName, TGenerics>
	implements GeneratedColumnBuilderUtil.Builder
{
	/** @internal */
	readonly [StringError] = {
		enum: "🚨 Enum values must be a non-empty array of strings",
		generated: GeneratedColumnBuilderUtil.ERR_TEXT,
	} as const;

	override readonly [ColumnBuilderHelper.Config]: StringColumnBuilderConfig;
	declare readonly [ColumnBuilderHelper.State]: TGenerics;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.String;

	constructor(
		name?: TName,
		config: StringColumnBuilderConfig = clone(
			DEFAULT_STRING_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}

	/** Narrow string type to a union of literal values. */
	enum<
		TSelf extends _StringColumnBuilder,
		const TValues extends ReadonlyArray<string>,
	>(this: TSelf, values: TValues): WithEnum<TSelf, TValues> {
		if (!Array.isArray(values) || values.length === 0)
			this[ColumnBuilderHelper.Throw](this[StringError].enum);

		return this[ColumnBuilderHelper.Factory]<
			_StringColumnBuilder,
			Partial<StringColumnState>,
			StringColumnBuilderConfig
		>({
			validator: [(v) => values.includes(v) || `Invalid enum value: ${v}`],
		}) as never;
	}

	generated<
		TSelf extends _StringColumnBuilder,
		TMode extends GeneratedColumnBuilderUtil.Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): true extends GeneratedColumnBuilderUtil.CanBeGenerated<
		TSelf[ColumnBuilderHelper.State]
	>
		? GeneratedColumnBuilderUtil.WithGenerated<TSelf, TMode>
		: TSelf[StringError]["generated"] {
		return GeneratedColumnBuilderUtil.setMethod({
			builder: this,
			cb: getRandomUuid,
			err: this[StringError].generated,
			mode,
		});
	}

	[ColumnBuilderHelper.Build]<
		TSelf extends _StringColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BaseColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new StringColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export const StringColumnBuilder = <const TName extends string>(name?: TName) =>
	new _StringColumnBuilder<TName, DefaultStringColumnState>(name);

export class StringColumn<
	const TName extends string,
	TState extends StringColumnState,
> extends BaseColumn<TName, TState> {
	override [ColumnHelper.Config]: StringColumnBuilderConfig<TState>;

	[ColumnHelper.Type] = ColumnTypeEnum.String;

	constructor(name: TName, config: StringColumnBuilderConfig<TState>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
