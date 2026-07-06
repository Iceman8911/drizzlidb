import type { GetIndexablePathsFromObject } from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import type { ColumnAndKeyPath, ColumnWithPathMethod } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type BlobLike = Blob | File;

interface BlobConstructor {
	prototype: BlobLike;
}

interface BlobColumnState extends ColumnState {}

interface BlobColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Blob;
}

export class BlobColumnBuilder<
	const TState extends BlobColumnState = BlobColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BlobColumnConfig;
	readonly "~column": BlobColumn;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Blob };
	}

	"~build"<TSelf extends BlobColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BlobColumn<TKey, TSelf["~state"]> {
		return new BlobColumn(table, key, this["~cfg"]);
	}
}

export class BlobColumn<
		TName extends string = string,
		TState extends BlobColumnState = BlobColumnState,
	>
	extends Column<TName, TState>
	implements ColumnWithPathMethod
{
	override "~cfg": BlobColumnConfig;

	constructor(table: Table, name: TName, config: BlobColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	path(
		keyPath: GetIndexablePathsFromObject<TState["outputType"]>,
	): ColumnAndKeyPath {
		return { column: this, path: keyPath };
	}
}

type BlobColumnDefaultState<TType extends BlobLike> = Satisfies<
	{
		inputType: TType;
		outputType: TType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BlobColumnState
>;

/** Pass the constructor of either a `Blob` or `File` for proper typing */
export function blob<TCtor extends BlobConstructor>(_ctor: TCtor) {
	return new BlobColumnBuilder<BlobColumnDefaultState<TCtor["prototype"]>>();
}
export namespace blob {
	export const type = ColumnTypeEnum.Blob;
}
