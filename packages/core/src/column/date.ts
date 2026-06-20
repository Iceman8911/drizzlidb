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
import type {
	ColumnBuild_Default,
	ColumnBuild_Update,
} from "./shared/types/column-build";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

type DateColumnState = ColumnShape_BaseColumnState;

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

type DateColumnBuilderConfig<
	TGenerics extends DateColumnState = DateColumnState,
> = ColumnConfig_BaseColumnBuilder<TGenerics>;

const DEFAULT_DATE_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies DateColumnBuilderConfig;

class _DateColumnBuilder<
	const TGenerics extends DateColumnState = DateColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly "~state": TGenerics;
	override readonly "~cfg": DateColumnBuilderConfig;

	"~type" = ColumnTypeEnum.Date;

	constructor(
		config: DateColumnBuilderConfig = clone(DEFAULT_DATE_COLUMN_BUILDER_CONFIG),
	) {
		super(config);

		this["~cfg"] = config;
	}

	/** Like `.default({ value })` but uses the current date. */
	defaultNow<TSelf extends _DateColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Default<TSelf> {
		const clonedConfig = _DateColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.defaultVal = () => new Date();

		return this["~fact"](clonedConfig);
	}

	/** Like `.update({ value })` but uses the current date. */
	updateNow<TSelf extends _DateColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Update<TSelf> {
		const clonedConfig = _DateColumnBuilder["~clone"](this["~cfg"]);

		clonedConfig.updater = () => new Date();

		return this["~fact"](clonedConfig);
	}

	"~build"<TSelf extends _DateColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): DateColumn<TKey, TSelf["~state"]> {
		return new DateColumn(table, key, this["~cfg"]);
	}
}

export const DateColumnBuilder = () =>
	new _DateColumnBuilder<DefaultDateColumnState>();

export class DateColumn<
	TName extends string = string,
	TGenerics extends DateColumnState = DateColumnState,
> extends BaseColumn<TName, TGenerics> {
	override "~cfg": DateColumnBuilderConfig<TGenerics>;

	"~type" = ColumnTypeEnum.Date;

	constructor(
		table: Table,
		name: TName,
		config: DateColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
