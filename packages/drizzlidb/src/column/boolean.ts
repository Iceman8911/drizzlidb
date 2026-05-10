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
import type { CodecColumnBuilderUtil } from "./shared/codec";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

interface BooleanColumnState
	extends SharedColumnTypeUtil.Shape.BaseColumnState {}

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
> extends CodecColumnBuilderUtil.Config<TGenerics, false> {}

const DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BooleanColumnBuilderConfig;

class _BooleanColumnBuilder<
	const TName extends string = string,
	const TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumnBuilder<TName, TGenerics> {
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: BooleanColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Boolean;

	constructor(
		name?: TName,
		config: BooleanColumnBuilderConfig = clone(
			DEFAULT_BOOLEAN_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}

	override [ColumnBuilderHelper.Factory]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends PartialDeep<SharedColumnTypeUtil.Shape.BaseColumnState>,
		TConfig extends
			PartialDeep<SharedColumnTypeUtil.Config.BaseColumnBuilder> = PartialDeep<
			SharedColumnTypeUtil.Config.BaseColumnBuilder<
				TSelf[ColumnBuilderHelper.State]
			>
		>,
	>(
		this: TSelf,
		updates: TConfig,
	): SharedColumnTypeUtil.Mutate.WithPatch<TSelf, TUpdates> {
		// If an index is set to be created, store it in an indexable form
		if (updates.indexName) {
			const newUpdates: BooleanColumnBuilderConfig = {
				...updates,
				codec: {
					fromDb: Boolean,
					toDb: (val: boolean) => (val ? 1 : 0),
				},
			};

			return super[ColumnBuilderHelper.Factory](newUpdates) as never;
		}

		return super[ColumnBuilderHelper.Factory](updates) as never;
	}

	[ColumnBuilderHelper.Build]<
		TSelf extends _BooleanColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BooleanColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new BooleanColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export const BooleanColumnBuilder = <const TName extends string>(
	name?: TName,
) => new _BooleanColumnBuilder<TName, DefaultBooleanColumnState>(name);

export class BooleanColumn<
	TName extends string = string,
	TGenerics extends BooleanColumnState = BooleanColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: BooleanColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Boolean;

	constructor(name: TName, config: BooleanColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
