/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import { ColumnTypeEnum } from "../shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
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
	ColumnBuilderHelper_State,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import {
	ColumnHelper_Config,
	ColumnHelper_Type,
} from "./shared/column-helpers";
import type {
	ColumnBuild_Default,
	ColumnBuild_Update,
} from "./shared/types/column-build";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

interface DateColumnState extends ColumnShape_BaseColumnState {}

type DefaultDateColumnState = Satisfies<
	{
		other: {
			dbType: Date;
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
			valueType: Date;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: Date;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: Date;
			hasUpdateVal: false;
		};
	},
	DateColumnState
>;

interface DateColumnBuilderConfig<
	TGenerics extends DateColumnState = DateColumnState,
> extends ColumnConfig_BaseColumnBuilder<TGenerics> {}

const DEFAULT_DATE_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies DateColumnBuilderConfig;

class _DateColumnBuilder<
	const TGenerics extends DateColumnState = DateColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly [ColumnBuilderHelper_State]: TGenerics;
	override readonly [ColumnBuilderHelper_Config]: DateColumnBuilderConfig;

	[ColumnBuilderHelper_Type] = ColumnTypeEnum.Date;

	constructor(
		config: DateColumnBuilderConfig = clone(DEFAULT_DATE_COLUMN_BUILDER_CONFIG),
	) {
		super(config);

		this[ColumnBuilderHelper_Config] = config;
	}

	/** Like `.default({ value })` but uses the current date. */
	defaultNow<TSelf extends _DateColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Default<TSelf> {
		return this[ColumnBuilderHelper_Factory]({
			defaultVal: () => new Date(),
		}) as never;
	}

	/** Like `.update({ value })` but uses the current date. */
	updateNow<TSelf extends _DateColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Update<TSelf> {
		return this[ColumnBuilderHelper_Factory]({
			updater: () => new Date(),
		}) as never;
	}

	[ColumnBuilderHelper_Build]<
		TSelf extends _DateColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): DateColumn<TKey, TSelf[ColumnBuilderHelper_State]> {
		return new DateColumn(
			table,
			key,
			this[ColumnBuilderHelper_Config],
		) as never;
	}
}

export const DateColumnBuilder = () =>
	new _DateColumnBuilder<DefaultDateColumnState>();

export class DateColumn<
	TName extends string = string,
	TGenerics extends DateColumnState = DateColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper_Config]: DateColumnBuilderConfig<TGenerics>;

	[ColumnHelper_Type] = ColumnTypeEnum.Date;

	constructor(
		table: Table,
		name: TName,
		config: DateColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper_Config] = config;
	}
}
