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
import {
	type GeneratedColumn_Builder,
	type GeneratedColumn_Config,
	GeneratedColumn_ERR_TEXT,
	type GeneratedColumn_Generics,
	type GeneratedColumn_Mode,
	GeneratedColumn_setMethod,
	type GeneratedColumn_WithGenerated,
} from "./shared/generated";

type BigIntColumnState = GeneratedColumn_Generics;

type DefaultBigIntColumnState = Satisfies<
	{
		other: { dbType: bigint };
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: bigint;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: bigint;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: bigint;
			hasUpdateVal: false;
		};
		generated: false;
	},
	BigIntColumnState
>;

type BigIntColumnBuilderConfig<
	TGenerics extends BigIntColumnState = BigIntColumnState,
> = GeneratedColumn_Config<TGenerics> &
	CodecColumnBuilderConfig<TGenerics, false>;

const DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
	type: { column: ColumnTypeEnum.Bigint },
} as const satisfies BigIntColumnBuilderConfig;

class _BigIntColumnBuilder<
		const TGenerics extends BigIntColumnState = BigIntColumnState,
	>
	extends BaseColumnBuilder<TGenerics>
	implements GeneratedColumn_Builder
{
	declare readonly "~state": TGenerics;
	override readonly "~cfg": BigIntColumnBuilderConfig;

	constructor(
		config: BigIntColumnBuilderConfig = clone(
			DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(config);

		this["~cfg"] = config;
	}

	generated<
		TSelf extends _BigIntColumnBuilder,
		TMode extends GeneratedColumn_Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): GeneratedColumn_WithGenerated<TSelf, TMode> {
		return GeneratedColumn_setMethod({
			builder: this,
			cb(): bigint {
				const time = BigInt(Date.now());

				const randBufOf32Bits = new Uint32Array(1) as Uint32Array;
				crypto.getRandomValues(randBufOf32Bits);

				const rand = BigInt(randBufOf32Bits[0] ?? 0);

				return (time << 32n) | rand;
			},
			err: GeneratedColumn_ERR_TEXT,
			mode,
		});
	}

	"~build"<TSelf extends _BigIntColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BigIntColumn<TKey, TSelf["~state"]>;
	"~build"(table: Table, key: string) {
		return new BigIntColumn(table, key, this["~cfg"]) as never;
	}
}

export const BigIntColumnBuilder = () =>
	new _BigIntColumnBuilder<DefaultBigIntColumnState>();

export class BigIntColumn<
	TName extends string = string,
	TGenerics extends BigIntColumnState = BigIntColumnState,
> extends BaseColumn<TName, TGenerics> {
	override "~cfg": BigIntColumnBuilderConfig<TGenerics>;

	constructor(
		table: Table,
		name: TName,
		config: BigIntColumnBuilderConfig<TGenerics>,
	) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
