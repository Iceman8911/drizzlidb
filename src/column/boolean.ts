import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import { getValueTypeName } from "@/shared/util";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { ColumnBuilder } from "./base";
import type { ColumnCodec } from "./shared/codec";
import { CodecDependentIndexableColumn } from "./shared/is-indexable";
import type {
	ColumnConfig,
	ColumnValidator,
} from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface BooleanColumnState extends ColumnState {}

interface BooleanColumnConfig extends ColumnConfig {
	codec?: ColumnCodec<boolean, number>;
}

export const BOOLEAN_COLUMN_CODEC = {
	decode: Boolean,
	encode: Number,
	isDecoded: (val) => typeof val === "boolean",
} as const satisfies ColumnCodec<boolean, number>;

interface BooleanColumnBuilderOptions {
	/** When `true`, the column stores an encoded, key-compatible numeric form
	 * (`0`/`1`) and is allowed to participate in indexes or primary keys.
	 *
	 * A non-`indexable` boolean column stores raw `true`/`false` and throws at
	 * schema definition time if used under an index or primary key.
	 */
	indexable?: boolean;
}

const DEFAULT_BOOLEAN_VALIDATOR = [
	(v) =>
		typeof v === "boolean" ||
		`Expected a boolean. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

// Since there are only 2 valid boolean values, I can model the enum domain by default
const DEFAULT_BOOLEAN_ENUM = new Set([
	true,
	false,
]) satisfies ColumnConfig["enum"];

export class BooleanColumnBuilder<
	const TState extends BooleanColumnState = BooleanColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BooleanColumnConfig;
	readonly "~column": BooleanColumn<string, string, TState>;

	constructor({ indexable }: BooleanColumnBuilderOptions) {
		super();

		this["~cfg"] = {
			codec: indexable ? BOOLEAN_COLUMN_CODEC : undefined,
			enum: DEFAULT_BOOLEAN_ENUM,
			validators: DEFAULT_BOOLEAN_VALIDATOR,
		};
	}

	"~build"<
		TSelf extends BooleanColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): BooleanColumn<TTableName, TKey, TSelf["~state"]> {
		return new BooleanColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

export class BooleanColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends BooleanColumnState = BooleanColumnState,
> extends CodecDependentIndexableColumn<TTableName, TName, TState> {
	declare "~builder": BooleanColumnBuilder<TState>;
	override "~cfg": BooleanColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Cheap;
	readonly "~type" = ColumnTypeEnum.Boolean;

	constructor(table: Table, name: TName, config: BooleanColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

type BooleanColumnDefaultState<THasCodec extends boolean> = Satisfies<
	{
		isIndexable: THasCodec;
		inputType: boolean;
		outputType: boolean;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BooleanColumnState
>;

/** Creates a boolean column builder.
 *
 * Booleans are not natively indexable. Pass `{ indexable: true }` to store an
 * encoded, key-compatible numeric form (`0`/`1`) so the column can participate
 * in indexes or primary keys; such a column decodes back to `boolean` on read.
 *
 * A default (non-indexable) boolean stores raw `true`/`false` and throws if indexed.
 */
export const boolean = <
	TOptions extends BooleanColumnBuilderOptions,
	THasCodec extends boolean = TOptions["indexable"] extends true ? true : false,
>(
	options: TOptions = {} as TOptions,
): BooleanColumnBuilder<BooleanColumnDefaultState<THasCodec>> =>
	new BooleanColumnBuilder<BooleanColumnDefaultState<THasCodec>>(options);
