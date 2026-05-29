/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "repo/column/base";
import type { CodecColumnBuilderConfig } from "repo/column/shared/codec";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_BaseColumnStatePatch,
} from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
import type { Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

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
} as const satisfies BooleanColumnBuilderConfig;

class _BooleanColumnBuilder<
	const TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly ["~state"]: TGenerics;
	override readonly ["~cfg"]: BooleanColumnBuilderConfig;

	["~type"] = ColumnTypeEnum.Boolean;

	constructor(
		config: BooleanColumnBuilderConfig = clone(
			DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	override ["~fact"]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends ColumnShape_BaseColumnStatePatch,
		TConfig extends
			ColumnConfig_BaseColumnBuilder = ColumnConfig_BaseColumnBuilder<
			TSelf["~state"]
		>,
	>(this: TSelf, updates: TConfig): ColumnMutate_WithPatch<TSelf, TUpdates> {
		// If an index is set to be created, store it in an indexable form
		if (updates.indexName) {
			const newUpdates: BooleanColumnBuilderConfig = {
				...updates,
				codec: {
					fromDb: Boolean,
					toDb: (val: boolean) => (val ? 1 : 0),
				},
			};

			return super["~fact"](newUpdates) as never;
		}

		return super["~fact"](updates) as never;
	}

	["~build"]<TSelf extends _BooleanColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BooleanColumn<TKey, TSelf["~state"]> {
		return new BooleanColumn(table, key, this["~cfg"]) as never;
	}
}

export const BooleanColumnBuilder = () =>
	new _BooleanColumnBuilder<DefaultBooleanColumnState>();

export class BooleanColumn<
	TName extends string = string,
	TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: BooleanColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Boolean;

	constructor(
		table: Table,
		name: TName,
		config: BooleanColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
