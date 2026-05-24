/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import { ColumnTypeEnum } from "../shared/column";
import type { IdbTypeBinary } from "../shared/types/idb";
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
	ColumnBuilderHelper_State,
	ColumnBuilderHelper_Type,
} from "./shared/column-builder-helpers";
import {
	ColumnHelper_Config,
	ColumnHelper_Type,
} from "./shared/column-helpers";
import type { ColumnConfig_BaseColumnBuilder } from "./shared/types/column-config";
import type { ColumnMutate_WithPatch } from "./shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "./shared/types/column-shape";

interface BinaryConstructor {
	prototype: IdbTypeBinary;
}

interface BinaryColumnState extends ColumnShape_BaseColumnState {}

type WithType<
	TBuilder extends BaseColumnBuilder,
	TType extends IdbTypeBinary,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		other: { dbType: TType };
		insertSurface: { valueType: TType };
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
	}
>;

type DefaultBinaryColumnState<TType extends IdbTypeBinary = IdbTypeBinary> =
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
> extends ColumnConfig_BaseColumnBuilder<TGenerics> {}

const DEFAULT_BINARY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BinaryColumnBuilderConfig;

class _BinaryColumnBuilder<
	const TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly [ColumnBuilderHelper_State]: TGenerics;
	override readonly [ColumnBuilderHelper_Config]: BinaryColumnBuilderConfig;

	[ColumnBuilderHelper_Type] = ColumnTypeEnum.Binary;

	constructor(
		config: BinaryColumnBuilderConfig = clone(
			DEFAULT_BINARY_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this[ColumnBuilderHelper_Config] = config;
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

	[ColumnBuilderHelper_Build]<
		TSelf extends _BinaryColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BinaryColumn<TKey, TSelf[ColumnBuilderHelper_State]> {
		return new BinaryColumn(
			table,
			key,
			this[ColumnBuilderHelper_Config],
		) as never;
	}
}

export const BinaryColumnBuilder = <TType extends IdbTypeBinary>() =>
	new _BinaryColumnBuilder<DefaultBinaryColumnState<TType>>();

export class BinaryColumn<
	TName extends string = string,
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper_Config]: BinaryColumnBuilderConfig<TGenerics>;

	[ColumnHelper_Type] = ColumnTypeEnum.Binary;

	constructor(
		table: Table,
		name: TName,
		config: BinaryColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this[ColumnHelper_Config] = config;
	}
}
