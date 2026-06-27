/** biome-ignore-all lint/style/noNonNullAssertion: <annoying with obviously bounded loops> */
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";

const ZERO_PREFIX = 0x7f;
const NEG_MAX_PREFIX = 0x7f;
const POS_MIN_PREFIX = 0x80;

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

export const getIndexableFromBigint = (value: bigint): Uint8Array => {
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
			code: DrizzlidbErrorCodeEnum.CodecError,
			details: { operation: "encode" },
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

// UNUSED
// export const getBigintFromIndexable = (bytes: Uint8Array): bigint => {
// 	if (bytes.length === 0) {
// 		throw new DrizzlidbError({
// 			code: DrizzlidbErrorCodeEnum.CodecError,
// 			details: { operation: "decode" },
// 			message: "Invalid bigint byte sequence.",
// 		});
// 	}

// 	const prefix = bytes[0]!;

// 	/**
// 	 * ZERO
// 	 */
// 	if (prefix === ZERO_PREFIX) {
// 		if (bytes.length !== 1) {
// 			throw new DrizzlidbError({
// 				code: DrizzlidbErrorCodeEnum.CodecError,
// 				details: { operation: "decode" },
// 				message: "Invalid zero encoding.",
// 			});
// 		}

// 		return 0n;
// 	}

// 	const negative = prefix < POS_MIN_PREFIX;

// 	const lengthByteCount = negative
// 		? NEG_MAX_PREFIX - prefix
// 		: prefix - POS_MIN_PREFIX;

// 	if (lengthByteCount <= 0) {
// 		throw new DrizzlidbError({
// 			code: DrizzlidbErrorCodeEnum.CodecError,
// 			details: { operation: "decode" },
// 			message: "Invalid bigint length prefix.",
// 		});
// 	}

// 	if (bytes.length < 1 + lengthByteCount + 1) {
// 		throw new DrizzlidbError({
// 			code: DrizzlidbErrorCodeEnum.CodecError,
// 			details: { operation: "decode" },
// 			message: "Invalid bigint byte sequence.",
// 		});
// 	}

// 	/**
// 	 * READ MAGNITUDE LENGTH
// 	 */
// 	let magnitudeLength = 0;

// 	for (let i = 1; i <= lengthByteCount; i += 1) {
// 		const raw = bytes[i]!;

// 		const byte = negative ? 0xff ^ raw : raw;

// 		magnitudeLength = magnitudeLength * 256 + byte;

// 		if (magnitudeLength > Number.MAX_SAFE_INTEGER) {
// 			throw new DrizzlidbError({
// 				code: DrizzlidbErrorCodeEnum.CodecError,
// 				details: { operation: "decode" },
// 				message: "Bigint byte length too large.",
// 			});
// 		}
// 	}

// 	const expectedLength = 1 + lengthByteCount + magnitudeLength;

// 	if (bytes.length !== expectedLength) {
// 		throw new DrizzlidbError({
// 			code: DrizzlidbErrorCodeEnum.CodecError,
// 			details: { operation: "decode" },
// 			message: "Invalid bigint byte length.",
// 		});
// 	}

// 	/**
// 	 * READ MAGNITUDE
// 	 */
// 	let magnitude = 0n;

// 	for (let i = 1 + lengthByteCount; i < bytes.length; i += 1) {
// 		const raw = bytes[i]!;

// 		const byte = negative ? 0xff ^ raw : raw;

// 		magnitude = (magnitude << 8n) | BigInt(byte);
// 	}

// 	return negative ? -magnitude : magnitude;
// };
