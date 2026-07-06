import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import {
	type ApplyGeneratedStateToColumnBuilder,
	applyGeneratedStateToColumnBuilder,
	GENERATED_COLUMN_BUILDER_ERR_TEXT,
	type GeneratedColumnBuilder,
	type GeneratedColumnConfig,
	type GeneratedColumnMode,
	type GeneratedColumnState,
} from "./shared/generated";

interface BigIntColumnState extends GeneratedColumnState {}

interface BigIntColumnConfig extends GeneratedColumnConfig {
	readonly type: typeof ColumnTypeEnum.Bigint;
}

const getRandomBigInt = (): bigint => {
	const time = BigInt(Date.now());

	const randBufOf32Bits = new Uint32Array(1);
	crypto.getRandomValues(randBufOf32Bits);

	const rand = BigInt(randBufOf32Bits[0] ?? 0);

	return (time << 32n) | rand;
};

export class BigIntColumnBuilder<
		const TState extends BigIntColumnState = BigIntColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": BigIntColumnConfig;
	readonly "~column": BigIntColumn;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Bigint };
	}

	generated<
		TSelf extends BigIntColumnBuilder,
		TMode extends GeneratedColumnMode = "insert",
	>(
		this: TSelf,
		mode?: TMode,
	): ApplyGeneratedStateToColumnBuilder<TSelf, TMode>;

	generated(mode?: GeneratedColumnMode) {
		return applyGeneratedStateToColumnBuilder({
			builder: this,
			cb: getRandomBigInt,
			err: GENERATED_COLUMN_BUILDER_ERR_TEXT,
			mode,
		});
	}

	"~build"<TSelf extends BigIntColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BigIntColumn<TKey, TSelf["~state"]>;
	"~build"(table: Table, key: string) {
		return new BigIntColumn(table, key, this["~cfg"]);
	}
}

export class BigIntColumn<
	TName extends string = string,
	TState extends BigIntColumnState = BigIntColumnState,
> extends Column<TName, TState> {
	override "~cfg": BigIntColumnConfig;

	constructor(table: Table, name: TName, config: BigIntColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

type BigIntColumnDefaultState = Satisfies<
	{
		inputType: bigint;
		outputType: bigint;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BigIntColumnState
>;

export function bigint() {
	return new BigIntColumnBuilder<BigIntColumnDefaultState>();
}
export namespace bigint {
	export const type = ColumnTypeEnum.Bigint;
}
