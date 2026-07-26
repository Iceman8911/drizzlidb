import type { TypedArray } from "type-fest";
import type { AdapterCompatibleValue } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Satisfies } from "../shared/types/util";
import { getValueTypeName } from "../shared/util";

import { Column, ColumnBuilder } from "./base";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type BytesLike = TypedArray | DataView | ArrayBuffer;

interface BytesColumnState extends ColumnState {
	inputType: BytesLike;
	outputType: BytesLike;
}

interface BytesColumnConfig extends ColumnConfig {}

export class BytesColumnBuilder<
	const TState extends BytesColumnState = BytesColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BytesColumnConfig = {};
	readonly "~column": BytesColumn<string, TState>;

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
	declare "~builder": BytesColumnBuilder<TState>;
	override "~cfg": BytesColumnConfig;
	readonly "~type" = ColumnTypeEnum.Bytes;

	constructor(table: string, name: TName, config: BytesColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(
		value: NonNullable<unknown>,
		isColumnIndexed: boolean,
	): AdapterCompatibleValue {
		if (
			value !== null &&
			!(value instanceof ArrayBuffer) &&
			!(value instanceof DataView) &&
			!ArrayBuffer.isView(value)
		)
			throw createValidationError(
				`Column '${this.name}' expects a TypedArray, DataView, or ArrayBuffer. Got ${getValueTypeName(value)}`,
				this.name,
			);

		return super["~check"](value, isColumnIndexed);
	}

	keyPath(keyPath: "length"): ColumnWithKeyPath {
		return { column: this, keyPath: keyPath };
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

/** Creates a bytes column for typed arrays, data views, or array buffers.
 *
 * If you want blob or file support, check out `blob()`.
 */
export const bytes = <
	TBytesLike extends BytesLike = BytesLike,
>(): BytesColumnBuilder<BytesColumnDefaultState<TBytesLike>> =>
	new BytesColumnBuilder();
