/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { IndexedDbType } from "../shared/types/idb";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

interface BinaryConstructor {
	prototype: IndexedDbType.Binary;
}

interface BinaryColumnState
	extends SharedColumnTypeUtil.Shape.BaseColumnState {}

type WithType<
	TBuilder extends BaseColumnBuilder,
	TType extends IndexedDbType.Binary,
> = SharedColumnTypeUtil.Mutate.WithPatch<
	TBuilder,
	{
		other: { dbType: TType };
		insertSurface: { valueType: TType };
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
	}
>;

type DefaultBinaryColumnState<
	TType extends IndexedDbType.Binary = IndexedDbType.Binary,
> = Satisfies<
	{
		other: {
			dbType: TType;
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
			valueType: TType;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: TType;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: TType;
			hasUpdateVal: false;
		};
	},
	BinaryColumnState
>;

interface BinaryColumnBuilderConfig<
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends SharedColumnTypeUtil.Config.BaseColumnBuilder<TGenerics> {}

const DEFAULT_BINARY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BinaryColumnBuilderConfig;

class _BinaryColumnBuilder<
	const TName extends string = string,
	const TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumnBuilder<TName, TGenerics> {
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: BinaryColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Binary;

	constructor(
		name?: TName,
		config: BinaryColumnBuilderConfig = clone(
			DEFAULT_BINARY_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}

	/** Specify the specific kind of binary data.
	 *
	 * @param _type no runtime use. purely for type inference.
	 */
	type<TType extends BinaryConstructor, TSelf extends BaseColumnBuilder>(
		this: TSelf,
		_type: TType,
	): WithType<TSelf, TType["prototype"]> {
		return this as never;
	}

	[ColumnBuilderHelper.Build]<
		TSelf extends _BinaryColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BinaryColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	> {
		return new BinaryColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export const BinaryColumnBuilder = <
	const TName extends string,
	TType extends IndexedDbType.Binary,
>(
	name?: TName,
) => new _BinaryColumnBuilder<TName, DefaultBinaryColumnState<TType>>(name);

export class BinaryColumn<
	TName extends string = string,
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: BinaryColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Binary;

	constructor(name: TName, config: BinaryColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
