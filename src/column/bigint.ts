import type { AdapterValidKey } from "@/adapter/shared";
import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import { getValueTypeName } from "@/shared/util";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import type { ColumnCodec } from "./shared/codec";
import {
	type ApplyGeneratedStateToColumnBuilder,
	applyGeneratedStateToColumnBuilder,
	GENERATED_COLUMN_BUILDER_ERR_TEXT,
	type GeneratedColumnBuilder,
	type GeneratedColumnConfig,
	type GeneratedColumnMode,
	type GeneratedColumnState,
} from "./shared/generated";
import { CodecDependentIndexableColumn } from "./shared/is-indexable";
import type { ColumnValidator } from "./shared/types/column-config";
import { ColumnWithEnumBuilder } from "./shared/with-enum";

type Sign = -1 | 0 | 1;

type SortableBigIntKey = Satisfies<
	[sign: 1 | -1, byteLength: number, magnitude: Uint8Array] | [sign: 0],
	AdapterValidKey
>;

interface BigIntColumnState extends GeneratedColumnState {}

interface BigIntColumnBuilderOptions {
	/** When `true`, the column stores an encoded, key-compatible sortable form
	 * (a sign/byte-length/magnitude tuple) and is allowed to participate in
	 * indexes or primary keys.
	 *
	 * A non-`indexable` bigint column stores raw bigints and throws at schema
	 * definition time if used under an index or primary key.
	 */
	indexable?: boolean;
}

interface BigIntColumnConfig extends GeneratedColumnConfig {
	codec?: ColumnCodec<bigint, SortableBigIntKey>;
	indexable?: boolean;
}

const BYTE_MASK = 0xffn;
const BIT_SHIFT_OFFSET = 8n;

const getSignFromBigInt = (bint: bigint): Sign =>
	bint < 0n ? -1 : bint > 0n ? 1 : 0;

/** Splits up a bigint value byte by byte */
const getMagnitudeFromBigInt = (bint: bigint, sign: Sign): Uint8Array => {
	let absoluteBint = sign >= 0 ? bint : -bint;

	const byteArr: number[] = [];

	while (absoluteBint) {
		const byte = absoluteBint & BYTE_MASK;

		// Invert the magnitudes if negative
		byteArr.push(Number(sign >= 0 ? byte : BYTE_MASK ^ byte));

		// Discard the byte we've pushed
		absoluteBint >>= BIT_SHIFT_OFFSET;
	}

	// big endian order
	return new Uint8Array(byteArr.reverse());
};

const getSortableFromBigInt = (bint: bigint): SortableBigIntKey => {
	const sign = getSignFromBigInt(bint);

	if (!sign) return [0];

	const magnitude = getMagnitudeFromBigInt(bint, sign);
	const byteLength = magnitude.length;

	return [sign, byteLength * sign, magnitude];
};

const getBigintFromSortable = (sortable: SortableBigIntKey): bigint => {
	let value = 0n;

	if (!sortable[0]) return value;

	const [sign, _, magnitude] = sortable;

	for (const byte of magnitude) {
		const bigByte = BigInt(byte);

		value =
			// Shift left for more space to add the other bytes
			(value << BIT_SHIFT_OFFSET) |
			// Un-invert magnitudes if negative
			(sign === 1 ? bigByte : BYTE_MASK ^ bigByte);
	}

	return value * BigInt(sign);
};

const getRandomBigInt = (): bigint => {
	const time = BigInt(Date.now());

	const randBufOf32Bits = new Uint32Array(1);
	crypto.getRandomValues(randBufOf32Bits);

	const rand = BigInt(randBufOf32Bits[0] ?? 0);

	return (time << 32n) | rand;
};

export const BIGINT_COLUMN_CODEC = {
	decode: getBigintFromSortable,
	encode: getSortableFromBigInt,
	isDecoded: (val) => typeof val === "bigint",
} as const satisfies ColumnCodec<bigint, SortableBigIntKey>;

const DEFAULT_BIGINT_VALIDATOR = [
	(v) =>
		typeof v === "bigint" ||
		`Expected a bigint. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

export class BigIntColumnBuilder<
		const TState extends BigIntColumnState = BigIntColumnState,
	>
	extends ColumnWithEnumBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": BigIntColumnConfig;
	readonly "~column": BigIntColumn<string, string, TState>;

	constructor({ indexable }: BigIntColumnBuilderOptions) {
		super();

		this["~cfg"] = {
			codec: indexable ? BIGINT_COLUMN_CODEC : undefined,
			validators: DEFAULT_BIGINT_VALIDATOR,
		};
	}

	generated<
		TSelf extends BigIntColumnBuilder,
		TMode extends GeneratedColumnMode = "insert",
	>(
		this: TSelf,
		mode?: TMode,
	): ApplyGeneratedStateToColumnBuilder<TSelf, TMode>;

	generated(mode?: GeneratedColumnMode) {
		return applyGeneratedStateToColumnBuilder({
			builder: this,
			cb: getRandomBigInt,
			err: GENERATED_COLUMN_BUILDER_ERR_TEXT,
			mode,
		});
	}

	"~build"<
		TSelf extends BigIntColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): BigIntColumn<TTableName, TKey, TSelf["~state"]> {
		return new BigIntColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

export class BigIntColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends BigIntColumnState = BigIntColumnState,
> extends CodecDependentIndexableColumn<TTableName, TName, TState> {
	declare "~builder": BigIntColumnBuilder<TState>;
	override "~cfg": BigIntColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Average;
	readonly "~type" = ColumnTypeEnum.Bigint;

	constructor(table: Table, name: TName, config: BigIntColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

type BigIntColumnDefaultState<THasCodec extends boolean> = Satisfies<
	{
		inputType: bigint;
		outputType: bigint;
		isIndexable: THasCodec;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BigIntColumnState
>;

/** Creates a bigint column builder.
 *
 * Bigints are not natively indexable. Pass `{ indexable: true }` to store an
 * encoded, key-compatible sortable form so the column can participate in
 * indexes or primary keys; such a column decodes back to `bigint` on read.
 *
 * A default (non-indexable) bigint stores raw bigints and throws at schema
 * definition time if indexed.
 */
export const bigint = <
	const TOptions extends BigIntColumnBuilderOptions,
	// Cacehd helpers
	const THasCodec extends boolean = TOptions["indexable"] extends true
		? true
		: false,
>(
	options: TOptions = {} as TOptions,
): BigIntColumnBuilder<BigIntColumnDefaultState<THasCodec>> =>
	new BigIntColumnBuilder<BigIntColumnDefaultState<THasCodec>>(options);
