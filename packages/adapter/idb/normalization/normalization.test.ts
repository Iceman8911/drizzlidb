/** biome-ignore-all lint/style/noNonNullAssertion: <annoying> */
/** biome-ignore-all lint/suspicious/noExplicitAny: <just for testing since the type is not important enough> */
import { describe, expect, it } from "bun:test";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { RESERVED_ROW_METADATA_IDENTIFIER } from "../../shared";
import { compareUint8Arrays } from "../../shared/comparison";
import { getIndexableFromBigint } from "./bigint";
import { getIndexableFromBoolean } from "./boolean";
import { KEY_PATH_REDIRECT_PREFIX } from "./constants";
import { getIndexableFromAdapterKey } from "./index";
import { attachMetadataToRow, detachMetadataFromRow } from "./metadata";
import { redirectKeyPath } from "./redirect";

describe(getIndexableFromBoolean.name, () => {
	it("true -> 1", () => {
		expect(getIndexableFromBoolean(true)).toBe(1);
	});

	it("false -> 0", () => {
		expect(getIndexableFromBoolean(false)).toBe(0);
	});
});

describe(getIndexableFromBigint.name, () => {
	it("zero -> Uint8Array.of(0x7f)", () => {
		expect(getIndexableFromBigint(0n)).toEqual(Uint8Array.of(0x7f));
	});

	it("small positive values", () => {
		// 1n: prefix=0x81 (lengthByteCount=1, positive), length=1, magnitude=1
		expect(getIndexableFromBigint(1n)).toEqual(Uint8Array.of(0x81, 0x01, 0x01));
		// 127n: prefix=0x81, length=1, magnitude=127
		expect(getIndexableFromBigint(127n)).toEqual(
			Uint8Array.of(0x81, 0x01, 0x7f),
		);
	});

	it("small negative values", () => {
		const neg1 = getIndexableFromBigint(-1n);
		expect(neg1[0]).toBe(0x7e); // lengthByteCount=1, negative
		expect(neg1.length).toBe(3);

		const neg128 = getIndexableFromBigint(-128n);
		expect(neg128[0]).toBe(0x7e); // lengthByteCount=1, negative
		expect(neg128.length).toBe(3); // 128n fits in 1 byte
	});

	it("medium values", () => {
		// 255n: prefix=0x81, length=1, magnitude=255
		expect(getIndexableFromBigint(255n)).toEqual(
			Uint8Array.of(0x81, 0x01, 0xff),
		);

		const neg256 = getIndexableFromBigint(-256n);
		expect(neg256[0]).toBe(0x7e); // lengthByteCount=1, negative
		expect(neg256.length).toBe(4);
	});

	it("large positive/negative: 2^63 - 1 and -(2^63) encode with correct sign prefix", () => {
		const max = 2n ** 63n - 1n;
		const encoded = getIndexableFromBigint(max);
		expect(encoded[0]!).toBeGreaterThanOrEqual(0x80); // positive

		const min = -(2n ** 63n);
		const encodedNeg = getIndexableFromBigint(min);
		expect(encodedNeg[0]!).toBeLessThan(0x80); // negative
	});

	it("very large value: 2^2000 encodes correctly", () => {
		// 2^2000 has ~250 bytes magnitude, lengthByteCount=1, prefix=0x81.
		const huge = 2n ** 2000n;
		const encoded = getIndexableFromBigint(huge);
		expect(encoded).toBeInstanceOf(Uint8Array);
		expect(encoded.length).toBeGreaterThan(250);
		expect(encoded[0]!).toBeGreaterThanOrEqual(0x80);
	});

	it("monotonicity: sorted order preserved in encoding", () => {
		const values = [-1000n, -100n, -10n, -1n, 0n, 1n, 10n, 100n, 1000n];
		const encoded = values.map(getIndexableFromBigint);

		for (let i = 0; i < encoded.length - 1; i++) {
			const cmp = compareUint8Arrays(encoded[i]!, encoded[i + 1]!);
			expect(cmp).toBe(-1);
		}
	});

	it("no collisions: distinct values produce distinct encodings", () => {
		const values = [-2n, -1n, 0n, 1n, 2n, 127n, 128n, -128n, -129n];
		const encoded = values.map(getIndexableFromBigint);

		for (let i = 0; i < encoded.length; i++) {
			for (let j = i + 1; j < encoded.length; j++) {
				if (values[i] !== values[j]) {
					const cmp = compareUint8Arrays(encoded[i]!, encoded[j]!);
					expect(cmp).not.toBe(0);
				}
			}
		}
	});
});

describe(getIndexableFromAdapterKey.name, () => {
	it("number passthrough", () => {
		expect(getIndexableFromAdapterKey(42)).toBe(42);
	});

	it("string passthrough", () => {
		expect(getIndexableFromAdapterKey("hello")).toBe("hello");
	});

	it("Date passthrough", () => {
		const d = new Date();
		expect(getIndexableFromAdapterKey(d)).toBe(d);
	});

	it("boolean -> 0|1", () => {
		expect(getIndexableFromAdapterKey(true)).toBe(1);
		expect(getIndexableFromAdapterKey(false)).toBe(0);
	});

	it("bigint -> Uint8Array", () => {
		const result = getIndexableFromAdapterKey(42n);
		expect(result).toBeInstanceOf(Uint8Array);
	});

	it("mixed array: [1n, true, 'x'] -> [Uint8Array, 1, 'x']", () => {
		const result = getIndexableFromAdapterKey([1n, true, "x"]) as [
			Uint8Array,
			number,
			string,
		];
		expect(result[0]).toBeInstanceOf(Uint8Array);
		expect(result[1]).toBe(1);
		expect(result[2]).toBe("x");
	});

	it("nested mixed array", () => {
		const result = getIndexableFromAdapterKey([1n, [true, 2n]]) as [
			Uint8Array,
			[number, Uint8Array],
		];
		expect(result[0]).toBeInstanceOf(Uint8Array);
		// true -> 1
		expect(result[1][0]).toBe(1);
		expect(result[1][1]).toBeInstanceOf(Uint8Array);
	});
});

describe(attachMetadataToRow.name, () => {
	it("single scalar bool path — preserves original field values", () => {
		const row = { flag: false, id: 1 };
		const result = attachMetadataToRow(row, ["flag"]);
		expect(result).toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);
		expect(result[RESERVED_ROW_METADATA_IDENTIFIER].idx.flag).toBe(0);
		// Original values must NOT be mutated to the encoded form
		expect(result.flag).toBe(false);
		expect(result.id).toBe(1);
	});

	it("single scalar bigint path encodes to Uint8Array", () => {
		const row = { amount: 42n, id: 1 };
		const result = attachMetadataToRow(row, ["amount"]);
		const encoded = result[RESERVED_ROW_METADATA_IDENTIFIER].idx
			.amount as Uint8Array;
		expect(encoded).toBeInstanceOf(Uint8Array);
		expect(encoded[0]!).toBeGreaterThanOrEqual(0x80); // positive
		// Original bigint value preserved on the row
		expect(result.amount).toBe(42n);
	});

	it("nested path: 'data.flag'", () => {
		const row = { data: { flag: true }, id: 1 };
		const result = attachMetadataToRow(row, ["data.flag"]);
		expect(
			(result[RESERVED_ROW_METADATA_IDENTIFIER].idx.data as any).flag,
		).toBe(1);
	});

	it("deep-merge: two nested paths sharing prefix", () => {
		const row = { a: { b: false, c: true }, id: 1 };
		const result = attachMetadataToRow(row, ["a.b", "a.c"]);
		// Both should be present in the same idx.a object
		expect((result[RESERVED_ROW_METADATA_IDENTIFIER].idx.a as any).b).toBe(0);
		expect((result[RESERVED_ROW_METADATA_IDENTIFIER].idx.a as any).c).toBe(1);
	});

	it("null path value -> skipped silently", () => {
		const row = { flag: null as never, id: 1 };
		const result = attachMetadataToRow(row, ["flag"]);
		// No meta entry for null — should not throw, no idx.flag
		expect(result[RESERVED_ROW_METADATA_IDENTIFIER].idx.flag).toBeUndefined();
	});

	it("non-null invalid value throws InternalError", () => {
		const row = { flag: { not: "a key" } as never, id: 1 };
		let err: unknown = null;
		try {
			attachMetadataToRow(row, ["flag"]);
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(DrizzlidbError);
		expect((err as DrizzlidbError).code).toBe(
			DrizzlidbErrorCodeEnum.InternalError,
		);
	});
});

describe(detachMetadataFromRow.name, () => {
	it("removes meta key, returns rest", () => {
		const row = {
			[RESERVED_ROW_METADATA_IDENTIFIER]: { idx: { flag: 1 } },
			id: 1,
		};
		const result = detachMetadataFromRow(row);
		expect(result).toEqual({ id: 1 } as never);
		expect(result).not.toHaveProperty(RESERVED_ROW_METADATA_IDENTIFIER);
	});

	it("no-op when row has no meta key", () => {
		const row = { flag: true, id: 1 };
		const result = detachMetadataFromRow(row);
		expect(result).toEqual({ flag: true, id: 1 });
	});
});

describe(redirectKeyPath.name, () => {
	it("redirects a simple keyPath", () => {
		expect(redirectKeyPath("foo.bar.baz")).toBe(
			`${KEY_PATH_REDIRECT_PREFIX}foo.bar.baz`,
		);
	});

	it("redirects a single segment", () => {
		expect(redirectKeyPath("flag")).toBe(`${KEY_PATH_REDIRECT_PREFIX}flag`);
	});
});
