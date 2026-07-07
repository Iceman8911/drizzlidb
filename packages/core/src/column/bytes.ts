import { ColumnTypeEnum } from "@repo/shared/column";
import type { TypedArray } from "type-fest";
import type { Satisfies } from "../shared/types/util";

import { Column, ColumnBuilder } from "./base";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type BytesLike = TypedArray | DataView | ArrayBuffer;

interface BytesConstructor {
	prototype: BytesLike;
}

interface BytesColumnState extends ColumnState {}

interface BytesColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Bytes;
}

export class BytesColumnBuilder<
	const TState extends BytesColumnState = BytesColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BytesColumnConfig;
	readonly "~column": BytesColumn<string, (typeof this)["~state"]>;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Bytes };
	}

	"~build"<TSelf extends BytesColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): BytesColumn<TKey, TSelf["~state"]> {
		return new BytesColumn(table, key, this["~cfg"]);
	}
}

export class BytesColumn<
		TName extends string = string,
		TState extends BytesColumnState = BytesColumnState,
	>
	extends Column<TName, TState>
	implements KeyPathableColumn
{
	override "~cfg": BytesColumnConfig;

	constructor(table: string, name: TName, config: BytesColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(keyPath: "length"): ColumnWithKeyPath {
		return { column: this, keyPath: keyPath, type: ColumnTypeEnum.Number };
	}
}

type BytesColumnDefaultState<TType extends BytesLike> = Satisfies<
	{
		inputType: TType;
		outputType: TType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BytesColumnState
>;

/** Pass the constructor of the appropriate typed array / array buffer / data view for proper typing */
export function bytes<TCtor extends BytesConstructor>(_ctor: TCtor) {
	return new BytesColumnBuilder<BytesColumnDefaultState<TCtor["prototype"]>>();
}
export namespace bytes {
	export const type = ColumnTypeEnum.Bytes;
}
