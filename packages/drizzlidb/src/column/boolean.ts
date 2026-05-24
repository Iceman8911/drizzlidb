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
import type { CodecColumnBuilderConfig } from "./shared/codec";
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
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type {
	ColumnShape_BaseColumnState,
	ColumnShape_BaseColumnStatePatch,
} from "./shared/types/column-shape";

interface BooleanColumnState extends ColumnShape_BaseColumnState {}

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

interface BooleanColumnBuilderConfig<
	TGenerics extends BooleanColumnState = BooleanColumnState,
> extends CodecColumnBuilderConfig<TGenerics, false> {}

const DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BooleanColumnBuilderConfig;

class _BooleanColumnBuilder<
	const TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly [ColumnBuilderHelper_State]: TGenerics;
	override readonly [ColumnBuilderHelper_Config]: BooleanColumnBuilderConfig;

	[ColumnBuilderHelper_Type] = ColumnTypeEnum.Boolean;

	constructor(
		config: BooleanColumnBuilderConfig = clone(
			DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this[ColumnBuilderHelper_Config] = config;
	}

	override [ColumnBuilderHelper_Factory]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends ColumnShape_BaseColumnStatePatch,
		TConfig extends
			ColumnConfig_BaseColumnBuilder = ColumnConfig_BaseColumnBuilder<
			TSelf[ColumnBuilderHelper_State]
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

			return super[ColumnBuilderHelper_Factory](newUpdates) as never;
		}

		return super[ColumnBuilderHelper_Factory](updates) as never;
	}

	[ColumnBuilderHelper_Build]<
		TSelf extends _BooleanColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BooleanColumn<TKey, TSelf[ColumnBuilderHelper_State]> {
		return new BooleanColumn(
			table,
			key,
			this[ColumnBuilderHelper_Config],
		) as never;
	}
}

export const BooleanColumnBuilder = () =>
	new _BooleanColumnBuilder<DefaultBooleanColumnState>();

export class BooleanColumn<
	TName extends string = string,
	TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper_Config]: BooleanColumnBuilderConfig<TGenerics>;

	[ColumnHelper_Type] = ColumnTypeEnum.Boolean;

	constructor(
		table: Table,
		name: TName,
		config: BooleanColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper_Config] = config;
	}
}
