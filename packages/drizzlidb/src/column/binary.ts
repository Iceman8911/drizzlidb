/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { IdbType } from "../shared/types/idb";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import type { Table } from "../table/table";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnMutate } from "./shared/types/column-mutate";
import type { ColumnShape } from "./shared/types/column-shape";

interface BinaryConstructor {
	prototype: IdbType.Binary;
}

interface BinaryColumnState extends ColumnShape.BaseColumnState {}

type WithType<
	TBuilder extends BaseColumnBuilder,
	TType extends IdbType.Binary,
> = ColumnMutate.WithPatch<
	TBuilder,
	{
		other: { dbType: TType };
		insertSurface: { valueType: TType };
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
	}
>;

type DefaultBinaryColumnState<TType extends IdbType.Binary = IdbType.Binary> =
	Satisfies<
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
> extends ColumnConfig.BaseColumnBuilder<TGenerics> {}

const DEFAULT_BINARY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BinaryColumnBuilderConfig;

export class _BinaryColumnBuilder<
	const TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: BinaryColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Binary;

	constructor(
		config: BinaryColumnBuilderConfig = clone(
			DEFAULT_BINARY_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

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
		table: Table,
		key: TKey,
	): BinaryColumn<TKey, TSelf[ColumnBuilderHelper.State]> {
		return new BinaryColumn(
			table,
			key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export const BinaryColumnBuilder = <TType extends IdbType.Binary>() =>
	new _BinaryColumnBuilder<DefaultBinaryColumnState<TType>>();

export class BinaryColumn<
	TName extends string = string,
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: BinaryColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Binary;

	constructor(
		table: Table,
		name: TName,
		config: BinaryColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper.Config] = config;
	}
}
