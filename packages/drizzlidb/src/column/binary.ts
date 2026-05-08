/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
import { ColumnTypeEnum } from "../shared/column";
import type { IndexedDbType, Satisfies } from "../shared/types";
import { clone } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import type { SharedColumnTypeUtil } from "./shared/types";

interface UnionToBinary {
	arrayBuffer: ArrayBuffer;
	blob: Blob;
	file: File;
	uint8Array: Uint8Array;
}

type Binary = Satisfies<
	UnionToBinary[keyof UnionToBinary],
	IndexedDbType.Binary
>;

interface BinaryColumnState
	extends SharedColumnTypeUtil.Shape.BaseColumnState {}

type WithType<
	TBuilder extends BaseColumnBuilder,
	TType extends keyof UnionToBinary,
> = SharedColumnTypeUtil.Mutate.WithPatch<
	TBuilder,
	{
		other: { dbType: UnionToBinary[TType] };
		insertSurface: { valueType: UnionToBinary[TType] };
		selectSurface: { valueType: UnionToBinary[TType] };
		updateSurface: { valueType: UnionToBinary[TType] };
	}
>;

type DefaultBinaryColumnState<TType extends Binary = Binary> = Satisfies<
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
	type<TType extends keyof UnionToBinary, TSelf extends BaseColumnBuilder>(
		this: TSelf,
		_type: TType,
	): WithType<TSelf, TType> {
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
	TType extends Binary,
>(
	name?: TName,
) => new _BinaryColumnBuilder<TName, DefaultBinaryColumnState<TType>>(name);

export class BinaryColumn<
	TName extends string = string,
	TGenerics extends BinaryColumnState = BinaryColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: BinaryColumnBuilderConfig<TGenerics>;

	constructor(name: TName, config: BinaryColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
