import type { AdapterCompatibleValue, AdapterValidKey } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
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

type Sign = -1 | 0 | 1;

type SortableBigIntKey = Satisfies<
	[sign: 1 | -1, byteLength: number, magnitude: Uint8Array] | [sign: 0],
	AdapterValidKey
>;

interface BigIntColumnState extends GeneratedColumnState {}

interface BigIntColumnConfig extends GeneratedColumnConfig {
	readonly codec: ColumnCodec<bigint, SortableBigIntKey>;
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

export class BigIntColumnBuilder<
		const TState extends BigIntColumnState = BigIntColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": BigIntColumnConfig = {
		codec: {
			decode: getBigintFromSortable,
			encode: getSortableFromBigInt,
			indexedOnly: true,
			isDecoded: (val) => typeof val === "bigint",
		},
	};
	readonly "~column": BigIntColumn<string, TState>;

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

	"~build"<TSelf extends BigIntColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): BigIntColumn<TKey, TSelf["~state"]>;
	"~build"(table: string, key: string) {
		return new BigIntColumn(table, key, this["~cfg"]);
	}
}

export class BigIntColumn<
	TName extends string = string,
	TState extends BigIntColumnState = BigIntColumnState,
> extends Column<TName, TState> {
	declare "~builder": BigIntColumnBuilder<TState>;
	override "~cfg": BigIntColumnConfig;
	readonly "~type" = ColumnTypeEnum.Bigint;

	constructor(table: string, name: TName, config: BigIntColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(
		value: NonNullable<unknown>,
		isColumnIndexed: boolean,
	): AdapterCompatibleValue {
		if (value !== null && typeof value !== "bigint")
			throw createValidationError(
				`Column '${this.name}' expects a bigint. Got ${typeof value}`,
				this.name,
			);

		return super["~check"](value, isColumnIndexed);
	}
}

type BigIntColumnDefaultState = Satisfies<
	{
		inputType: bigint;
		outputType: bigint;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BigIntColumnState
>;

/** Creates a bigint column builder.
 *
 * While bigints aren't directly indexable, this builder than an internal codec for seamless converssion effectively providing indexability support
 */
export const bigint = (): BigIntColumnBuilder<BigIntColumnDefaultState> =>
	new BigIntColumnBuilder();
