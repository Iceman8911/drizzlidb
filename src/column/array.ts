import type { AdapterValidKey } from "@/adapter/shared";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface ArrayColumnState extends ColumnState {
	inputType: AdapterValidKey[];
	outputType: AdapterValidKey[];
}

interface ArrayColumnConfig extends ColumnConfig {}

export class ArrayColumnBuilder<
	const TState extends ArrayColumnState = ArrayColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": ArrayColumnConfig = {};
	readonly "~column": ArrayColumn<string, TState>;

	"~build"<TSelf extends ArrayColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): ArrayColumn<TKey, TSelf["~state"]> {
		return new ArrayColumn(table, key, this["~cfg"]);
	}
}

export class ArrayColumn<
		TName extends string = string,
		TState extends ArrayColumnState = ArrayColumnState,
	>
	extends Column<TName, TState>
	implements KeyPathableColumn
{
	declare "~builder": ArrayColumnBuilder<TState>;
	override "~cfg": ArrayColumnConfig;

	constructor(table: string, name: TName, config: ArrayColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(keyPath: "length"): ColumnWithKeyPath {
		return { column: this, keyPath: keyPath };
	}
}

type ArrayColumnDefaultState = Satisfies<
	{
		inputType: AdapterValidKey[];
		outputType: AdapterValidKey[];
		indexType: "none";
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	ArrayColumnState
>;

/** Creates a new array column builder.
 *
 * Arrays initialized like this can only store idb-indexable values like numbers, strings, dates, buffers, and typed arrays. If you want to store more datatypes / tuples, look into using `json()`.
 *
 * Specify the type the
 */
export function array<TType extends AdapterValidKey>(): PatchColumnBuilderState<
	ArrayColumnBuilder<ArrayColumnDefaultState>,
	{ inputType: TType[]; outputType: TType[] },
	ArrayColumnState
>;
export function array() {
	return new ArrayColumnBuilder();
}
