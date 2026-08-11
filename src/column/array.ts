import type { AdapterCompatibleValue, AdapterValidKey } from "@/adapter/shared";
import { isValidAdapterKey } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { getValueTypeName } from "../shared/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface ArrayColumnState extends ColumnState {
	inputType: AdapterValidKey[];
	outputType: AdapterValidKey[];
}

/** Optional configuration for {@link array}. */
interface ArrayColumnOptions {
	/** Max number of elements validated per insert/update. Bounds O(n) check
	 * on large arrays. Elements beyond this are trusted.
	 * @default 16
	 */
	maxCheck?: number;
}

interface ArrayColumnConfig extends ColumnConfig, ArrayColumnOptions {}

const DEFAULT_MAX_CHECK = 16;

export class ArrayColumnBuilder<
	const TState extends ArrayColumnState = ArrayColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": ArrayColumnConfig;
	readonly "~column": ArrayColumn<string, TState>;

	constructor(config: ArrayColumnConfig = {}) {
		super();
		this["~cfg"] = config;
	}

	"~build"<TSelf extends ArrayColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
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
	readonly "~type" = ColumnTypeEnum.Array;

	constructor(table: Table, name: TName, config: ArrayColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(value: NonNullable<unknown>): AdapterCompatibleValue {
		if (value !== null) {
			const { name } = this;

			if (!Array.isArray(value))
				throw createValidationError(
					`Column '${name}' expects an array. Got ${getValueTypeName(value)}`,
					name,
				);

			const limit = this["~cfg"].maxCheck ?? DEFAULT_MAX_CHECK;

			for (let i = 0; i < Math.min(value.length, limit); i++) {
				if (!isValidAdapterKey(value[i]))
					throw createValidationError(
						`Column '${name}': element at index ${i} is not an adapter-valid key. Got type '${getValueTypeName(value[i])}'`,
						name,
					);
			}
		}

		return super["~check"](value);
	}

	keyPath<TSelf extends ArrayColumn>(
		this: TSelf,
		keyPath: "length",
	): ColumnWithKeyPath<TSelf, "length"> {
		return { column: this, keyPath };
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
export function array<TType extends AdapterValidKey>(
	options?: ArrayColumnOptions,
): PatchColumnBuilderState<
	ArrayColumnBuilder<ArrayColumnDefaultState>,
	{ inputType: TType[]; outputType: TType[] },
	ArrayColumnState
>;
export function array(options?: ArrayColumnOptions): ArrayColumnBuilder {
	return new ArrayColumnBuilder({ maxCheck: options?.maxCheck });
}
