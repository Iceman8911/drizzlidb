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
import type { DeepPartial, Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

export interface NumberColumnState extends GeneratedColumn_Generics {
	isAutoIncrementing: boolean;
}

type NumberColumnStatePatch = DeepPartial<NumberColumnState>;

type NumberColumnBuilderConfig<
	TGenerics extends NumberColumnState = NumberColumnState,
> = GeneratedColumn_Config<TGenerics> & {
	isAutoIncrementing?: boolean;
};

const DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies NumberColumnBuilderConfig;

type CanAutoIncrement<TGenerics extends NumberColumnState> =
	true extends TGenerics["indexMeta"]["isPrimaryKey"]
		? true extends TGenerics["isAutoIncrementing"]
			? false
			: true
		: false;

type WithNumberColumnBuilderState<
	TBuilder extends _NumberColumnBuilder,
	TUpdates extends NumberColumnStatePatch,
> = ColumnMutate_WithPatch<TBuilder, TUpdates>;

type WithAutoIncrement<TBuilder extends _NumberColumnBuilder> =
	WithNumberColumnBuilderState<
		TBuilder,
		{ isAutoIncrementing: true; insertSurface: { presence: "optional" } }
	>;

let generatedLastAt = 0,
	generatedCounter = 0;

const NumberError = "~numErr" as const;
type NumberError = typeof NumberError;

class _NumberColumnBuilder<
		const TGenerics extends NumberColumnState = NumberColumnState,
	>
	extends BaseColumnBuilder<TGenerics>
	implements GeneratedColumn_Builder
{
	/** @internal */
	readonly [NumberError] = {
		autoIncrement:
			"🚨 Only `.autoIncrement()` can only be used once on `.primary({})` key columns.",
		generated: `${GeneratedColumn_ERR_TEXT} `.concat(
			"`.autoIncrement()` counts too.",
		),
	} as const;

	override readonly ["~cfg"]: NumberColumnBuilderConfig;
	declare readonly ["~state"]: TGenerics;

	["~type"] = ColumnTypeEnum.Number;

	constructor(
		config: NumberColumnBuilderConfig = clone(
			DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	autoIncrement<TSelf extends _NumberColumnBuilder>(
		this: TSelf,
	): true extends CanAutoIncrement<TSelf["~state"]>
		? WithAutoIncrement<TSelf>
		: TSelf[NumberError]["autoIncrement"] {
		const { isPrimaryKey, isAutoIncrementing } = this["~cfg"];

		if (!isPrimaryKey || isAutoIncrementing)
			this["~throw"](this[NumberError].autoIncrement);

		return this["~fact"]<
			_NumberColumnBuilder,
			Partial<NumberColumnState>,
			NumberColumnBuilderConfig
		>({ isAutoIncrementing: true }) as never;
	}

	generated<
		TSelf extends _NumberColumnBuilder,
		TMode extends GeneratedColumn_Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): true extends GeneratedColumn_CanBeGenerated<TSelf["~state"]>
		? true extends TSelf["~state"]["isAutoIncrementing"]
			? TSelf[NumberError]["generated"]
			: GeneratedColumn_WithGenerated<TSelf, TMode>
		: TSelf[NumberError]["generated"] {
		return GeneratedColumn_setMethod({
			builder: this,
			cb(): number {
				const now = Date.now();

				if (now === generatedLastAt) {
					generatedCounter++;
				} else {
					generatedLastAt = now;
					generatedCounter = 0;
				}

				return now * 1024 + generatedCounter;
			},
			err: this[NumberError].generated,
			mode,
		});
	}

	["~build"]<TSelf extends _NumberColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): NumberColumn<TKey, TSelf["~state"]> {
		return new NumberColumn(table, key, this["~cfg"]) as never;
	}
}

type DefaultNumberColumnState = Satisfies<
	{
		other: {
			dbType: number;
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
			valueType: number;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: number;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: number;
			hasUpdateVal: false;
		};
		isAutoIncrementing: false;
		generated: false;
	},
	NumberColumnState
>;

/** Don't try indexing a column that may have the value of NaN */
export const NumberColumnBuilder = () =>
	new _NumberColumnBuilder<DefaultNumberColumnState>();

export class NumberColumn<
	TName extends string = string,
	TState extends NumberColumnState = NumberColumnState,
> extends BaseColumn<TName, TState> {
	override readonly ["~cfg"]: NumberColumnBuilderConfig<TState>;

	readonly ["~type"] = ColumnTypeEnum.Number;

	constructor(
		table: Table,
		name: TName,
		config: NumberColumnBuilderConfig<TState>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
