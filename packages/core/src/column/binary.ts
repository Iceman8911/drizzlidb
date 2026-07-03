import type {
	AdapterBinaryValue,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import type { ColumnAndKeyPath, ColumnWithPathMethod } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface BinaryConstructor {
	prototype: AdapterBinaryValue;
}

interface BinaryColumnState extends ColumnState {}

interface BinaryColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Binary;
}

export class BinaryColumnBuilder<
	const TState extends BinaryColumnState = BinaryColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BinaryColumnConfig;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Binary };
	}

	"~build"<TSelf extends BinaryColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BinaryColumn<TKey, TSelf["~state"]> {
		return new BinaryColumn(table, key, this["~cfg"]);
	}
}

export class BinaryColumn<
		TName extends string = string,
		TState extends BinaryColumnState = BinaryColumnState,
	>
	extends Column<TName, TState>
	implements ColumnWithPathMethod
{
	override "~cfg": BinaryColumnConfig;

	constructor(table: Table, name: TName, config: BinaryColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	path(
		keyPath: GetIndexablePathsFromObject<TState["outputType"]>,
	): ColumnAndKeyPath {
		return { column: this, path: keyPath };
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
export function binary<TCtor extends BinaryConstructor>(_ctor: TCtor) {
	return new BinaryColumnBuilder<
		BinaryColumnDefaultState<TCtor["prototype"]>
	>();
}
export namespace binary {
	export const type = ColumnTypeEnum.Binary;
}
