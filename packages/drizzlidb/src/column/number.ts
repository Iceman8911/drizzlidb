/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import type { PartialDeep } from "type-fest";
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import { GeneratedColumnBuilderUtil } from "./shared/generated";
import type { SharedColumnTypeUtil } from "./shared/types";

export interface NumberColumnState extends GeneratedColumnBuilderUtil.Generics {
	isAutoIncrementing: boolean;
}

interface NumberColumnBuilderConfig<
	TGenerics extends NumberColumnState = NumberColumnState,
> extends GeneratedColumnBuilderUtil.Config<TGenerics> {
	isAutoIncrementing?: boolean;
}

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
	TUpdates extends PartialDeep<NumberColumnState>,
> = SharedColumnTypeUtil.Mutate.WithPatch<TBuilder, TUpdates>;

type WithAutoIncrement<TBuilder extends _NumberColumnBuilder> =
	WithNumberColumnBuilderState<
		TBuilder,
		{ isAutoIncrementing: true; insertSurface: { presence: "optional" } }
	>;

let generatedLastAt = 0,
	generatedCounter = 0;

const NumberError = Symbol(ColumnBuilderHelper.getSymbolName("numErr"));
type NumberError = typeof NumberError;

class _NumberColumnBuilder<
		const TName extends string = string,
		const TGenerics extends NumberColumnState = NumberColumnState,
	>
	extends BaseColumnBuilder<TName, TGenerics>
	implements GeneratedColumnBuilderUtil.Builder
{
	/** @internal */
	readonly [NumberError] = {
		autoIncrement:
			"🚨 Only `.autoIncrement()` can only be used once on `.primary({})` key columns.",
		generated: `${GeneratedColumnBuilderUtil.ERR_TEXT} \`.autoIncrement()\` counts too.`,
	} as const;

	override readonly [ColumnBuilderHelper.Config]: NumberColumnBuilderConfig;
	declare readonly [ColumnBuilderHelper.State]: TGenerics;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Number;

	constructor(
		name?: TName,
		config: NumberColumnBuilderConfig = clone(
			DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}
	/** Make this primary key column autoincrement.
	 *
	 * This column will be optional in its `insert` type.
	 */
	autoIncrement<TSelf extends _NumberColumnBuilder>(
		this: TSelf,
	): true extends CanAutoIncrement<TSelf[ColumnBuilderHelper.State]>
		? WithAutoIncrement<TSelf>
		: TSelf[NumberError]["autoIncrement"] {
		const { isPrimaryKey, isAutoIncrementing } =
			this[ColumnBuilderHelper.Config];

		if (!isPrimaryKey || isAutoIncrementing)
			this[ColumnBuilderHelper.Throw](this[NumberError].autoIncrement);

		return this[ColumnBuilderHelper.Factory]<
			_NumberColumnBuilder,
			Partial<NumberColumnState>,
			NumberColumnBuilderConfig
		>({ isAutoIncrementing: true }) as never;
	}

	generated<
		TSelf extends _NumberColumnBuilder,
		TMode extends GeneratedColumnBuilderUtil.Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): true extends GeneratedColumnBuilderUtil.CanBeGenerated<
		TSelf[ColumnBuilderHelper.State]
	>
		? true extends TSelf[ColumnBuilderHelper.State]["isAutoIncrementing"]
			? TSelf[NumberError]["generated"]
			: GeneratedColumnBuilderUtil.WithGenerated<TSelf, TMode>
		: TSelf[NumberError]["generated"] {
		return GeneratedColumnBuilderUtil.setMethod({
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

	[ColumnBuilderHelper.Build]<
		TSelf extends _NumberColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): NumberColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new NumberColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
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
export const NumberColumnBuilder = <const TName extends string>(name?: TName) =>
	new _NumberColumnBuilder<TName, DefaultNumberColumnState>(name);

export class NumberColumn<
	TName extends string = string,
	TState extends NumberColumnState = NumberColumnState,
> extends BaseColumn<TName, TState> {
	override [ColumnHelper.Config]: NumberColumnBuilderConfig<TState>;

	[ColumnHelper.Type] = ColumnTypeEnum.Number;

	constructor(name: TName, config: NumberColumnBuilderConfig<TState>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
