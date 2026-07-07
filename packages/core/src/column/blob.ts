import type {
	AdapterValidKeyEnum,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import { ColumnTypeEnum } from "@repo/shared/column";
import { createInvalidSchemaError } from "../shared/error";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type BlobLike = Blob | File;

interface BlobConstructor {
	prototype: BlobLike;
}

interface BlobColumnState extends ColumnState {
	inputType: BlobLike;
	outputType: BlobLike;
}

interface BlobColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Blob;
}

export class BlobColumnBuilder<
	const TState extends BlobColumnState = BlobColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BlobColumnConfig;
	readonly "~column": BlobColumn<string, (typeof this)["~state"]>;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Blob };
	}

	"~build"<TSelf extends BlobColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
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
	implements KeyPathableColumn
{
	override "~cfg": BlobColumnConfig;

	constructor(table: string, name: TName, config: BlobColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath(
		keyPath: GetIndexablePathsFromObject<TState["outputType"]>,
	): ColumnWithKeyPath {
		let type: AdapterValidKeyEnum | undefined;

		switch (keyPath) {
			case "size":
			case "lastModified":
				type = ColumnTypeEnum.Number;
				break;
			case "type":
			case "name":
				type = ColumnTypeEnum.String;
				break;
		}

		if (!type)
			throw createInvalidSchemaError(
				`Unsupported key path. Got '${keyPath}'. Blob columns only support valid key paths available on 'Blob' and 'File' types`,
			);

		return { column: this, keyPath: keyPath, type };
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
