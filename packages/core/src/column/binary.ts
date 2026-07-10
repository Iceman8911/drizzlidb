import type { AdapterBinaryValue } from "@repo/adapter/shared";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface BinaryConstructor {
	prototype: AdapterBinaryValue;
}

interface BinaryColumnState extends ColumnState {}

interface BinaryColumnConfig extends ColumnConfig {}

export class BinaryColumnBuilder<
	const TState extends BinaryColumnState = BinaryColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BinaryColumnConfig;

	declare readonly "~column": BinaryColumn<string, TState>;

	"~build"<TSelf extends BinaryColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): BinaryColumn<TKey, TSelf["~state"]> {
		return new BinaryColumn(table, key, this["~cfg"]);
	}
}

type BinaryColumnDefaultState<TType extends AdapterBinaryValue> = Satisfies<
	{
		inputType: TType;
		outputType: TType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BinaryColumnState
>;

/** Pass the constructor of the appropriate binary type (File, Blob, U8IntArray, etc) for proper typing */
export const binary = <TCtor extends BinaryConstructor>(_ctor: TCtor) =>
	new BinaryColumnBuilder<BinaryColumnDefaultState<TCtor["prototype"]>>();

export class BinaryColumn<
	TName extends string = string,
	TState extends BinaryColumnState = BinaryColumnState,
> extends Column<TName, TState> {
	override "~cfg": BinaryColumnConfig;

	constructor(table: string, name: TName, config: BinaryColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
