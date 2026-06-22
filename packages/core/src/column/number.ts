/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { DeepPartial, Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnIndexTypeEnum } from "./shared/enum";
import {
	type GeneratedColumn_Builder,
	type GeneratedColumn_Config,
	GeneratedColumn_ERR_TEXT,
	type GeneratedColumn_Generics,
	type GeneratedColumn_Mode,
	GeneratedColumn_setMethod,
	type GeneratedColumn_WithGenerated,
} from "./shared/generated";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";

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

class _NumberColumnBuilder<
		const TGenerics extends NumberColumnState = NumberColumnState,
	>
	extends BaseColumnBuilder<TGenerics>
	implements GeneratedColumn_Builder
{
	override readonly "~cfg": NumberColumnBuilderConfig;
	declare readonly "~state": TGenerics;

	"~type" = ColumnTypeEnum.Number;

	constructor(
		config: NumberColumnBuilderConfig = clone(
			DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Autoincrements the primary key number builder.
	 *
	 * NOTE: Only works if the builder is set as the primary key.
	 */
	autoIncrement<TSelf extends _NumberColumnBuilder>(
		this: TSelf,
	): WithAutoIncrement<TSelf> {
		if (!this["~getIdxType"](ColumnIndexTypeEnum.Primary))
			this["~throw"](
				"Only primary key number builders can be set to autoincrement",
			);

		if (this["~cfg"].isAutoIncrementing)
			this["~throw"]("Builder is already set to autoincrement");

		const clonedConfig = BaseColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.isAutoIncrementing = true;

		return this["~fact"](clonedConfig);
	}

	generated<
		TSelf extends _NumberColumnBuilder,
		TMode extends GeneratedColumn_Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): GeneratedColumn_WithGenerated<TSelf, TMode> {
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
			err: `${GeneratedColumn_ERR_TEXT} Or be set to autoincrement`,
			mode,
		});
	}

	"~build"<TSelf extends _NumberColumnBuilder, TKey extends string>(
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
	override readonly "~cfg": NumberColumnBuilderConfig<TState>;

	readonly "~type" = ColumnTypeEnum.Number;

	constructor(
		table: Table,
		name: TName,
		config: NumberColumnBuilderConfig<TState>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
