/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import type { CodecColumnBuilderConfig } from "./shared/codec";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

type BooleanColumnState = ColumnShape_BaseColumnState;

type DefaultBooleanColumnState = Satisfies<
	{
		other: {
			dbType: boolean;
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
			valueType: boolean;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: boolean;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: boolean;
			hasUpdateVal: false;
		};
	},
	BooleanColumnState
>;

type BooleanColumnBuilderConfig<
	TGenerics extends BooleanColumnState = BooleanColumnState,
> = CodecColumnBuilderConfig<TGenerics, false>;

const DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
	type: { column: ColumnTypeEnum.Boolean },
} as const satisfies BooleanColumnBuilderConfig;

class _BooleanColumnBuilder<
	const TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly "~state": TGenerics;
	override readonly "~cfg": BooleanColumnBuilderConfig;

	constructor(
		config: BooleanColumnBuilderConfig = clone(
			DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	"~build"<TSelf extends _BooleanColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BooleanColumn<TKey, TSelf["~state"]> {
		return new BooleanColumn(table, key, this["~cfg"]);
	}
}

export const BooleanColumnBuilder = () =>
	new _BooleanColumnBuilder<DefaultBooleanColumnState>();

export class BooleanColumn<
	TName extends string = string,
	TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumn<TName, TGenerics> {
	override "~cfg": BooleanColumnBuilderConfig<TGenerics>;

	constructor(
		table: Table,
		name: TName,
		config: BooleanColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
