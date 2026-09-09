// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { compareAdapterKeys } from "@/adapter/shared";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import { ColumnTypeEnum } from "@/shared/column";
import { BIGINT_COLUMN_CODEC, BigIntColumn, bigint } from "./bigint";
import { createMockTableReference } from "./shared/test-util";
import type { InferColumnTypeAsObject } from "./shared/types/column-helpers";

const mockTable = createMockTableReference();

describe(bigint, () => {
	it("should have `.enum()` narrow type and enforce membership at runtime", () => {
		const bigBuilder = bigint().enum(1n, 2n);
		type bigBuilderState = (typeof bigBuilder)["~state"];

		const bigColumn = bigBuilder["~build"](mockTable, "tier");
		type bigColumn = typeof bigColumn;

		expectTypeOf<
			bigBuilderState["inputType"] & bigBuilderState["outputType"]
		>().toEqualTypeOf<1n | 2n>();
		expectTypeOf<InferColumnTypeAsObject<bigColumn, "select">>().toEqualTypeOf<{
			tier: 1n | 2n;
		}>();

		expect(bigColumn["~onInsert"](1n)).toBe(1n);
		expectToThrowDrizzlidbError(
			() => bigColumn["~onInsert"](3n),
			DrizzlidbErrorCodeEnum.ValidationError,
		);
	});

	it("should preserve the builder type", () => {
		const builder = bigint();

		type builder = (typeof builder)["~state"];

		expectTypeOf<
			builder["inputType"] & builder["outputType"]
		>().toEqualTypeOf<bigint>();
	});

	it("should allow generated bigint columns", () => {
		const onInsertBuilder = bigint().generated("insert");
		const alwaysBuilder = bigint().generated("always");

		const onInsertConfig = onInsertBuilder["~cfg"];
		const alwaysConfig = alwaysBuilder["~cfg"];
		const onInsertColumn = onInsertBuilder["~build"](mockTable, "inserted_id");
		const alwaysColumn = alwaysBuilder["~build"](mockTable, "updated_id");

		expect(onInsertConfig.defaultVal?.kind).toBe("cb");
		expect(onInsertConfig.updater).toBeUndefined();
		expect(!!onInsertConfig.isReadonly).toBeFalse();
		expect(onInsertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.defaultVal?.kind).toBe("cb");
		expect(alwaysConfig.updater?.kind).toBe("cb");
		expect(alwaysConfig.isReadonly).toBeTrue();
		expect(alwaysConfig.isGenerated).toBe("always");

		type onInsertColumn = typeof onInsertColumn;
		type alwaysColumn = typeof alwaysColumn;

		expectTypeOf<
			InferColumnTypeAsObject<onInsertColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<onInsertColumn, "select">
		>().toEqualTypeOf<{
			inserted_id: bigint;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<onInsertColumn, "update">
		>().toEqualTypeOf<{
			inserted_id?: bigint;
		}>();

		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "insert">
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "select">
		>().toEqualTypeOf<{
			updated_id: bigint;
		}>();
		expectTypeOf<
			InferColumnTypeAsObject<alwaysColumn, "update">
		>().toEqualTypeOf<{}>();
	});

	it("should produce correct bare column surface", () => {
		const col = bigint()["~build"](mockTable, "x");
		type col = typeof col;

		expectTypeOf<InferColumnTypeAsObject<col, "insert">>().toEqualTypeOf<{
			x: bigint;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "select">>().toEqualTypeOf<{
			x: bigint;
		}>();
		expectTypeOf<InferColumnTypeAsObject<col, "update">>().toEqualTypeOf<{
			x?: bigint;
		}>();
	});

	describe("rejection", () => {
		it("should throw on multiple generated calls on the same builder", () => {
			const builder = bigint().generated();

			expectToThrowDrizzlidbError(() => {
				builder.generated();
			}, DrizzlidbErrorCodeEnum.InvalidSchema);
		});

		it("should throw when generated is called after default", () => {
			expectToThrowDrizzlidbError(
				() => bigint().default(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should throw when generated is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).generated(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("should throw when readonly is called after update", () => {
			expectToThrowDrizzlidbError(
				() => bigint().update(0n).readonly(),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});
});

describe("codec", () => {
	const codec = BIGINT_COLUMN_CODEC;

	/**
	 * Exhaustive sorted value vector — covers 1/2/3+ byte boundaries,
	 * zero, and equal-magnitude opposite-sign pairs. Ascending order
	 * is the ground truth the codec must preserve.
	 */
	const VALUES = [
		// Huge
		-(2n ** 256n + 1n),
		-(2n ** 256n),
		-(2n ** 256n - 1n),

		-(2n ** 128n + 1n),
		-(2n ** 128n),
		-(2n ** 128n - 1n),

		-(2n ** 64n + 1n),
		-(2n ** 64n),
		-(2n ** 64n - 1n),

		// 3-byte boundary
		-65_537n,
		-65_536n,
		-65_535n,
		-65_534n,

		// 2-byte boundary
		-257n,
		-256n,
		-255n,
		-254n,

		// 1-byte signed-ish boundary
		-129n,
		-128n,
		-127n,

		// Small
		-50n,
		-30n,
		-3n,
		-2n,
		-1n,

		0n,

		1n,
		2n,
		3n,
		30n,
		50n,

		// 1-byte signed-ish boundary
		127n,
		128n,
		129n,

		// 2-byte boundary
		254n,
		255n,
		256n,
		257n,

		500n,

		// 3-byte boundary
		65_534n,
		65_535n,
		65_536n,
		65_537n,

		// Large powers
		2n ** 64n - 1n,
		2n ** 64n,
		2n ** 64n + 1n,

		2n ** 128n - 1n,
		2n ** 128n,
		2n ** 128n + 1n,

		2n ** 256n - 1n,
		2n ** 256n,
		2n ** 256n + 1n,
	] as const;

	it("should preserve ascending input order in encoded output", () => {
		const encoded = VALUES.map((v) => codec.encode(v));

		for (let i = 1; i < encoded.length; i += 1) {
			const prev = encoded[i - 1];
			const curr = encoded[i];

			if (prev == null || curr == null) {
				throw new Error("unreachable");
			}

			expect(compareAdapterKeys(prev, curr)).toBeLessThan(0);
		}
	});

	it("should produce byte-identical encodings for the same input (determinism)", () => {
		for (const value of VALUES) {
			const a = codec.encode(value);
			const b = codec.encode(value);
			expect(compareAdapterKeys(a, b)).toBe(0);
			expect(a.length).toBe(b.length);
		}
	});

	it("should round-trip every value back to the original bigint", () => {
		for (const value of VALUES) {
			expect(codec.decode(codec.encode(value))).toBe(value);
		}
	});

	describe(BigIntColumn, () => {
		it("stores raw bigints by default (non-indexable)", () => {
			expect(bigint()["~build"](mockTable, "big")["~onInsert"](1n)).toBe(1n);
		});

		it("encodes bigints when indexable", () => {
			const col = bigint({ indexable: true })["~build"](mockTable, "big");
			expect(col["~onInsert"](0n)).toEqual([0]);
			// non-zero values encode to a sortable tuple, not the raw bigint
			expect(col["~onInsert"](1n)).not.toBe(1n);
		});

		it("rejects non-bigints", () => {
			expectToThrowDrizzlidbError(
				() => bigint()["~build"](mockTable, "big")["~onInsert"](1),
				DrizzlidbErrorCodeEnum.ValidationError,
			);
		});

		it("should have Bigint discriminant on built column", () => {
			const col = bigint()["~build"](mockTable, "big");
			expect(col["~type"]).toBe(ColumnTypeEnum.Bigint);
			expectTypeOf<(typeof col)["~type"]>().toEqualTypeOf<
				typeof ColumnTypeEnum.Bigint
			>();
		});
	});
});
