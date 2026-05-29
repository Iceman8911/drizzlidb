/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */

import type { AdapterValueBinary } from "repo/column/../../../adapter/shared/types/adapter";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "repo/column/base";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { ColumnMutate_WithPatch } from "repo/column/shared/types/column-mutate";
import type { ColumnShape_BaseColumnState } from "repo/column/shared/types/column-shape";
import { ColumnTypeEnum } from "repo/shared/column";
import type { Satisfies } from "repo/shared/types/util";
import { clone } from "repo/shared/util";
import type { Table } from "repo/table/table";

type BinaryConstructor = {
	prototype: AdapterValueBinary;
};

type BinaryColumnState = ColumnShape_BaseColumnState;

type WithType<
	TBuilder extends BaseColumnBuilder,
	TType extends AdapterValueBinary,
> = ColumnMutate_WithPatch<
	TBuilder,
	{
		other: { dbType: TType };
		insertSurface: { valueType: TType };
		selectSurface: { valueType: TType };
		updateSurface: { valueType: TType };
	}
>;

type DefaultBinaryColumnState<
	TType extends AdapterValueBinary = AdapterValueBinary,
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

type BinaryColumnBuilderConfig<
	TGenerics extends BinaryColumnState = BinaryColumnState,
> = ColumnConfig_BaseColumnBuilder<TGenerics>;

const DEFAULT_BINARY_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BinaryColumnBuilderConfig;

class _BinaryColumnBuilder<
	const TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumnBuilder<TGenerics> {
	declare readonly ["~state"]: TGenerics;
	override readonly ["~cfg"]: BinaryColumnBuilderConfig;

	["~type"] = ColumnTypeEnum.Binary;

	constructor(
		config: BinaryColumnBuilderConfig = clone(
			DEFAULT_BINARY_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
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

	["~build"]<TSelf extends _BinaryColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BinaryColumn<TKey, TSelf["~state"]> {
		return new BinaryColumn(table, key, this["~cfg"]) as never;
	}
}

export const BinaryColumnBuilder = <TType extends AdapterValueBinary>() =>
	new _BinaryColumnBuilder<DefaultBinaryColumnState<TType>>();

export class BinaryColumn<
	TName extends string = string,
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumn<TName, TGenerics> {
	override ["~cfg"]: BinaryColumnBuilderConfig<TGenerics>;

	["~type"] = ColumnTypeEnum.Binary;

	constructor(
		table: Table,
		name: TName,
		config: BinaryColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
