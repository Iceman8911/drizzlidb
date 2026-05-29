/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "repo/column/base";
import type {
	GeneratedColumn_Builder,
	GeneratedColumn_CanBeGenerated,
	GeneratedColumn_Config,
	GeneratedColumn_Generics,
	GeneratedColumn_Mode,
	GeneratedColumn_WithGenerated,
} from "repo/column/shared/generated";
import {
	GeneratedColumn_ERR_TEXT,
	GeneratedColumn_setMethod,
} from "repo/column/shared/generated";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import { ColumnTypeEnum } from "repo/shared/column";
import type { Satisfies } from "repo/shared/types/util";
import { clone, getRandomUuid } from "repo/shared/util";
import type { Table } from "repo/table/table";

type StringColumnState = GeneratedColumn_Generics;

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

type StringColumnBuilderConfig<
	TGenerics extends StringColumnState = StringColumnState,
> = GeneratedColumn_Config<TGenerics>;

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

const StringError = "~strErr" as const;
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

	override readonly ["~cfg"]: StringColumnBuilderConfig;
	declare readonly ["~state"]: TGenerics;

	["~type"] = ColumnTypeEnum.String;

	constructor(
		config: StringColumnBuilderConfig = clone(
			DEFAULT_STRING_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Narrow string type to a union of literal values. */
	enum<
		TSelf extends _StringColumnBuilder,
		const TValues extends ReadonlyArray<string>,
	>(this: TSelf, ...values: TValues): WithEnum<TSelf, TValues> {
		if (values.length === 0) this["~throw"](this[StringError].enum);

		return this["~fact"]<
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
	): true extends GeneratedColumn_CanBeGenerated<TSelf["~state"]>
		? GeneratedColumn_WithGenerated<TSelf, TMode>
		: TSelf[StringError]["generated"] {
		return GeneratedColumn_setMethod({
			builder: this,
			cb: getRandomUuid,
			err: this[StringError].generated,
			mode,
		});
	}

	["~build"]<TSelf extends _StringColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): StringColumn<TKey, TSelf["~state"]> {
		return new StringColumn(table, key, this["~cfg"]);
	}
}

export const StringColumnBuilder = () =>
	new _StringColumnBuilder<DefaultStringColumnState>();

export class StringColumn<
	const TName extends string,
	TState extends StringColumnState,
> extends BaseColumn<TName, TState> {
	override ["~cfg"]: StringColumnBuilderConfig<TState>;

	["~type"] = ColumnTypeEnum.String;

	constructor(
		table: Table,
		name: TName,
		config: StringColumnBuilderConfig<TState>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
