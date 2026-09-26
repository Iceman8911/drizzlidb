import type { GetIndexablePathsFromObject } from "@/adapter/shared";
import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { getValueTypeName } from "../shared/util";
import { ColumnBuilder } from "./base";
import { NonIndexableColumn } from "./shared/is-indexable";
import type { ColumnWithKeyPath, KeyPathableColumn } from "./shared/keypath";
import type {
	ColumnConfig,
	ColumnValidator,
} from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type BlobLike = Blob | File;

interface BlobColumnState extends ColumnState {
	inputType: BlobLike;
	outputType: BlobLike;
}

interface BlobColumnConfig extends ColumnConfig {}

const DEFAULT_BLOB_VALIDATOR = [
	(v) =>
		v instanceof Blob ||
		`Expected an instance of a Blob. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

export class BlobColumnBuilder<
	const TState extends BlobColumnState = BlobColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BlobColumnConfig;
	readonly "~column": BlobColumn<string, string, TState>;

	constructor() {
		super();
		this["~cfg"] = { validators: DEFAULT_BLOB_VALIDATOR };
	}

	"~build"<
		TSelf extends BlobColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): BlobColumn<TTableName, TKey, TSelf["~state"]> {
		return new BlobColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

export class BlobColumn<
		const TTableName extends string = string,
		TName extends string = string,
		TState extends BlobColumnState = BlobColumnState,
	>
	extends NonIndexableColumn<TTableName, TName, TState>
	implements KeyPathableColumn
{
	declare "~builder": BlobColumnBuilder<TState>;
	override "~cfg": BlobColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Costly;
	readonly "~type" = ColumnTypeEnum.Blob;

	constructor(table: Table, name: TName, config: BlobColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	keyPath<
		TSelf extends BlobColumn,
		TKeyPath extends GetIndexablePathsFromObject<TState["outputType"]>,
	>(this: TSelf, keyPath: TKeyPath): ColumnWithKeyPath<TSelf, TKeyPath> {
		return { column: this, keyPath: keyPath };
	}
}

type BlobColumnDefaultState<TType extends BlobLike> = Satisfies<
	{
		isIndexable: false;
		inputType: TType;
		outputType: TType;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BlobColumnState
>;

/** Creates a blob column builder capable of storing either blobs, files, or anything extending them.
 *
 * For typed arrays and buffers, see `bytes()`.
 */
export const blob = <TBlobLike extends BlobLike>(): BlobColumnBuilder<
	BlobColumnDefaultState<TBlobLike>
> => new BlobColumnBuilder();
