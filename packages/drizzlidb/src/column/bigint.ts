/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics stuff> */
/** biome-ignore-all lint/style/noNonNullAssertion: <perf> */
import type { PartialDeep } from "type-fest";
import { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { Satisfies } from "../shared/types/util";
import { clone } from "../shared/util";
import {
	BaseColumn,
	BaseColumnBuilder,
	DEFAULT_COLUMN_BUILDER_CONFIG,
} from "./base";
import type { CodecColumnBuilderUtil } from "./shared/codec";
import { ColumnBuilderHelper } from "./shared/column-builder-helpers";
import { ColumnHelper } from "./shared/column-helpers";
import { GeneratedColumnBuilderUtil } from "./shared/generated";
import type { SharedColumnTypeUtil } from "./shared/types";

interface BigIntColumnState extends GeneratedColumnBuilderUtil.Generics {}

type DefaultBigIntColumnState = Satisfies<
	{
		other: { dbType: bigint };
		indexMeta: {
			isEnabled: false;
			isUnique: false;
			isPrimaryKey: false;
			name: string;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: bigint;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: bigint;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: bigint;
			hasUpdateVal: false;
		};
		generated: false;
	},
	BigIntColumnState
>;

interface BigIntColumnBuilderConfig<
	TGenerics extends BigIntColumnState = BigIntColumnState,
> extends GeneratedColumnBuilderUtil.Config<TGenerics>,
		CodecColumnBuilderUtil.Config<TGenerics, false> {}

const DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
} as const satisfies BigIntColumnBuilderConfig;

const ZERO_PREFIX = 0x7f;
const NEG_MAX_PREFIX = 0x7f;
const POS_MIN_PREFIX = 0x80;

const { InternalError } = DrizzlidbErrorCodeEnum;

/**
 * Counts minimal bytes needed to store unsigned bigint.
 */
const bigintByteLength = (value: bigint): number => {
	let bytes = 0;

	while (value > 0n) {
		value >>= 8n;
		bytes += 1;
	}

	return bytes || 1;
};

/**
 * Counts minimal bytes needed to store unsigned JS number.
 */
const numberByteLength = (value: number): number => {
	let bytes = 0;

	while (value > 0) {
		value >>>= 8;
		bytes += 1;
	}

	return bytes || 1;
};

export const toSortableBytes = (value: bigint): Uint8Array => {
	/**
	 * ZERO
	 */
	if (value === 0n) {
		return Uint8Array.of(ZERO_PREFIX);
	}

	const negative = value < 0n;
	let magnitude = negative ? -value : value;

	/**
	 * Determine magnitude byte length.
	 */
	const magnitudeLength = bigintByteLength(magnitude);

	/**
	 * Determine length-field byte length.
	 */
	const lengthByteCount = numberByteLength(magnitudeLength);

	if (lengthByteCount > NEG_MAX_PREFIX) {
		throw new DrizzlidbError({
			code: InternalError,
			message: "Bigint magnitude is too large to encode.",
		});
	}

	/**
	 * Total:
	 * prefix + length + magnitude
	 */
	const out = new Uint8Array(1 + lengthByteCount + magnitudeLength);

	/**
	 * PREFIX
	 */
	out[0] = negative
		? NEG_MAX_PREFIX - lengthByteCount
		: POS_MIN_PREFIX + lengthByteCount;

	/**
	 * WRITE LENGTH
	 *
	 * Big-endian.
	 */
	let len = magnitudeLength;

	for (let i = lengthByteCount; i >= 1; i -= 1) {
		const byte = len & 0xff;

		out[i] = negative ? 0xff ^ byte : byte;

		len >>>= 8;
	}

	/**
	 * WRITE MAGNITUDE
	 *
	 * Big-endian.
	 */
	for (let i = out.length - 1; i >= 1 + lengthByteCount; i -= 1) {
		const byte = Number(magnitude & 0xffn);

		out[i] = negative ? 0xff ^ byte : byte;

		magnitude >>= 8n;
	}

	return out;
};

export const fromSortableBytes = (bytes: Uint8Array): bigint => {
	if (bytes.length === 0) {
		throw new DrizzlidbError({
			code: InternalError,
			message: "Invalid bigint byte sequence.",
		});
	}

	const prefix = bytes[0]!;

	/**
	 * ZERO
	 */
	if (prefix === ZERO_PREFIX) {
		if (bytes.length !== 1) {
			throw new DrizzlidbError({
				code: InternalError,
				message: "Invalid zero encoding.",
			});
		}

		return 0n;
	}

	const negative = prefix < POS_MIN_PREFIX;

	const lengthByteCount = negative
		? NEG_MAX_PREFIX - prefix
		: prefix - POS_MIN_PREFIX;

	if (lengthByteCount <= 0) {
		throw new DrizzlidbError({
			code: InternalError,
			message: "Invalid bigint length prefix.",
		});
	}

	if (bytes.length < 1 + lengthByteCount + 1) {
		throw new DrizzlidbError({
			code: InternalError,
			message: "Invalid bigint byte sequence.",
		});
	}

	/**
	 * READ MAGNITUDE LENGTH
	 */
	let magnitudeLength = 0;

	for (let i = 1; i <= lengthByteCount; i += 1) {
		const raw = bytes[i]!;

		const byte = negative ? 0xff ^ raw : raw;

		magnitudeLength = magnitudeLength * 256 + byte;

		if (magnitudeLength > Number.MAX_SAFE_INTEGER) {
			throw new DrizzlidbError({
				code: InternalError,
				message: "Bigint byte length too large.",
			});
		}
	}

	const expectedLength = 1 + lengthByteCount + magnitudeLength;

	if (bytes.length !== expectedLength) {
		throw new DrizzlidbError({
			code: InternalError,
			message: "Invalid bigint byte length.",
		});
	}

	/**
	 * READ MAGNITUDE
	 */
	let magnitude = 0n;

	for (let i = 1 + lengthByteCount; i < bytes.length; i += 1) {
		const raw = bytes[i]!;

		const byte = negative ? 0xff ^ raw : raw;

		magnitude = (magnitude << 8n) | BigInt(byte);
	}

	return negative ? -magnitude : magnitude;
};

// type WithBigIntColumnBuilderState<
// 	TBuilder extends _BigIntColumnBuilder,
// 	TUpdates extends Partial<BigIntColumnState>,
// > = WithColumnBuilderState<TBuilder, TUpdates>;

const BigIntErr = Symbol(ColumnBuilderHelper.getSymbolName("bigIntErr"));
type BigIntErr = typeof BigIntErr;

class _BigIntColumnBuilder<
		const TName extends string = string,
		const TGenerics extends BigIntColumnState = BigIntColumnState,
	>
	extends BaseColumnBuilder<TName, TGenerics>
	implements GeneratedColumnBuilderUtil.Builder
{
	declare readonly [ColumnBuilderHelper.State]: TGenerics;
	override readonly [ColumnBuilderHelper.Config]: BigIntColumnBuilderConfig;

	[ColumnBuilderHelper.Type] = ColumnTypeEnum.Bigint;

	/** @internal */
	readonly [BigIntErr] = {
		generated: GeneratedColumnBuilderUtil.ERR_TEXT,
	} as const;

	constructor(
		name?: TName,
		config: BigIntColumnBuilderConfig = clone(
			DEFAULT_NUMBER_COLUMN_BUILDER_CONFIG,
		),
	) {
		super(name, config);

		this[ColumnBuilderHelper.Config] = config;
	}

	override [ColumnBuilderHelper.Factory]<
		TSelf extends BaseColumnBuilder,
		TUpdates extends PartialDeep<SharedColumnTypeUtil.Shape.BaseColumnState>,
		TConfig extends
			PartialDeep<SharedColumnTypeUtil.Config.BaseColumnBuilder> = PartialDeep<
			SharedColumnTypeUtil.Config.BaseColumnBuilder<
				TSelf[ColumnBuilderHelper.State]
			>
		>,
	>(
		this: TSelf,
		updates: TConfig,
	): SharedColumnTypeUtil.Mutate.WithPatch<TSelf, TUpdates> {
		// If an index is set to be created, store it in an indexable form
		if (updates.indexName) {
			const newUpdates: BigIntColumnBuilderConfig = {
				...updates,
				codec: {
					fromDb: (val: Uint8Array): bigint => fromSortableBytes(val),
					toDb: (val: bigint): Uint8Array => toSortableBytes(val),
				},
			};

			return super[ColumnBuilderHelper.Factory](newUpdates) as never;
		}

		return super[ColumnBuilderHelper.Factory](updates) as never;
	}

	generated<
		TSelf extends _BigIntColumnBuilder,
		TMode extends GeneratedColumnBuilderUtil.Mode = "insert",
	>(
		this: TSelf,
		mode: TMode = "insert" as TMode,
	): true extends GeneratedColumnBuilderUtil.CanBeGenerated<
		TSelf[ColumnBuilderHelper.State]
	>
		? GeneratedColumnBuilderUtil.WithGenerated<TSelf, TMode>
		: TSelf[BigIntErr]["generated"] {
		return GeneratedColumnBuilderUtil.setMethod({
			builder: this,
			cb(): bigint {
				const time = BigInt(Date.now());

				const randBufOf32Bits = new Uint32Array(1) as Uint32Array;
				crypto.getRandomValues(randBufOf32Bits);

				const rand = BigInt(randBufOf32Bits[0] ?? 0);

				return (time << 32n) | rand;
			},
			err: this[BigIntErr].generated,
			mode,
		});
	}

	[ColumnBuilderHelper.Build]<
		TSelf extends BaseColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BaseColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	>;
	[ColumnBuilderHelper.Build]<
		TSelf extends _BigIntColumnBuilder,
		TKey extends string,
	>(
		this: TSelf,
		key: TKey,
	): BigIntColumn<
		ColumnHelper.PickColumnName<TName, TKey>,
		TSelf[ColumnBuilderHelper.State]
	>;
	[ColumnBuilderHelper.Build](key: string) {
		return new BigIntColumn(
			this.name ?? key,
			this[ColumnBuilderHelper.Config],
		) as never;
	}
}

export const BigIntColumnBuilder = <const TName extends string>(name?: TName) =>
	new _BigIntColumnBuilder<TName, DefaultBigIntColumnState>(name);

export class BigIntColumn<
	TName extends string = string,
	TGenerics extends BigIntColumnState = BigIntColumnState,
> extends BaseColumn<TName, TGenerics> {
	override [ColumnHelper.Config]: BigIntColumnBuilderConfig<TGenerics>;

	[ColumnHelper.Type] = ColumnTypeEnum.Bigint;

	constructor(name: TName, config: BigIntColumnBuilderConfig<TGenerics>) {
		super(name, config);
		this[ColumnHelper.Config] = config;
	}
}
