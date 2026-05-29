/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "repo/column/base";
import type {
	ColumnBuild_Default,
	ColumnBuild_Update,
} from "repo/column/shared/types/column-build";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
import type { Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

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
	declare readonly ["~state"]: TGenerics;
	override readonly ["~cfg"]: DateColumnBuilderConfig;

	["~type"] = ColumnTypeEnum.Date;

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
		return this["~fact"]({
			defaultVal: () => new Date(),
		}) as never;
	}

	/** Like `.update({ value })` but uses the current date. */
	updateNow<TSelf extends _DateColumnBuilder>(
		this: TSelf,
	): ColumnBuild_Update<TSelf> {
		return this["~fact"]({
			updater: () => new Date(),
		}) as never;
	}

	["~build"]<TSelf extends _DateColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): DateColumn<TKey, TSelf["~state"]> {
		return new DateColumn(table, key, this["~cfg"]) as never;
	}
}

export const DateColumnBuilder = () =>
	new _DateColumnBuilder<DefaultDateColumnState>();

export class DateColumn<
	TName extends string = string,
	TGenerics extends DateColumnState = DateColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: DateColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Date;

	constructor(
		table: Table,
		name: TName,
		config: DateColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
