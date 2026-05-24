// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import { DrizzlidbErrorCodeEnum } from "../shared/error";
import { expectToThrowDrizzlidbError } from "../shared/test";
import { BigIntColumnBuilder } from "./bigint";
import type { ColumnBuilderHelper_State } from "./shared/column-builder-helpers";
import {
	ColumnBuilderHelper_Build,
	ColumnBuilderHelper_Config,
} from "./shared/column-builder-helpers";
import type { GeneratedColumn_CanBeGenerated } from "./shared/generated";
import { createTableMock } from "./shared/test";
import type {
	ColumnCanBe_Default,
	ColumnCanBe_Readonly,
} from "./shared/types/column-guards";

describe(BigIntColumnBuilder.name, () => {
	const compareBytes = (left: Uint8Array, right: Uint8Array): number => {
		const minLength = Math.min(left.length, right.length);
		for (let i = 0; i < minLength; i += 1) {
			const leftByte = left[i] ?? 0;
			const rightByte = right[i] ?? 0;
			const delta = leftByte - rightByte;
			if (delta !== 0) {
				return delta;
			}
		}
		return left.length - right.length;
	};

	it("should preserve the builder name and default bigint config", () => {
		const builder = BigIntColumnBuilder();

		const column = builder[ColumnBuilderHelper_Build](
			createTableMock(),
			"count",
		);

		expect(column.name).toBe("count");
		expect(!!builder[ColumnBuilderHelper_Config].defaultVal).toBe(false);

		type builder = (typeof builder)[ColumnBuilderHelper_State];

		expectTypeOf<
			builder["insertSurface"]["valueType"] &
				builder["selectSurface"]["valueType"] &
				builder["updateSurface"]["valueType"]
		>().toEqualTypeOf<bigint>();
		expectTypeOf<ColumnCanBe_Default<builder>>().toEqualTypeOf<true>();
	});

	it("should allow generated bigint columns", () => {
		const onInsertBuilder = BigIntColumnBuilder()
			.unique({ name: "inserted_id_unique_idx" })
			.generated("insert");
		const alwaysBuilder = BigIntColumnBuilder()
			.generated("always")
			.unique({ name: "updated_id_unique_idx" });

		const onInsertConfig = onInsertBuilder[ColumnBuilderHelper_Config];
		const alwaysConfig = alwaysBuilder[ColumnBuilderHelper_Config];
		const onInsertColumn = onInsertBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"inserted_id",
		);
		const alwaysColumn = alwaysBuilder[ColumnBuilderHelper_Build](
			createTableMock(),
			"updated_id",
		);

		expect(onInsertConfig.defaultVal).toBeFunction();
		expect(onInsertConfig.generated).toBe("insert");

		expect(alwaysConfig.defaultVal).toBeFunction();
		expect(alwaysConfig.updater).toBeFunction();
		expect(alwaysConfig.isReadonly).toBeTrue();
		expect(alwaysConfig.generated).toBe("always");

		type onInsertBuilder = (typeof onInsertBuilder)[ColumnBuilderHelper_State];
		type alwaysBuilder = (typeof alwaysBuilder)[ColumnBuilderHelper_State];
		type onInsertColumn = typeof onInsertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expectTypeOf<
			onInsertBuilder["insertSurface"]["valueType"] &
				onInsertBuilder["selectSurface"]["valueType"] &
				onInsertBuilder["updateSurface"]["valueType"] &
				alwaysBuilder["insertSurface"]["valueType"] &
				alwaysBuilder["selectSurface"]["valueType"] &
				alwaysBuilder["updateSurface"]["valueType"]
		>().toEqualTypeOf<bigint>();

		expectTypeOf<ColumnCanBe_Readonly<onInsertBuilder>>().toEqualTypeOf<true>();
		expectTypeOf<
			GeneratedColumn_CanBeGenerated<onInsertBuilder>
		>().toEqualTypeOf<false>();
		expectTypeOf<onInsertBuilder["generated"]>().toEqualTypeOf<"insert">();
		expectTypeOf<onInsertColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<onInsertColumn["select"]>().toEqualTypeOf<{
			inserted_id: bigint;
		}>();
		expectTypeOf<onInsertColumn["update"]>().toEqualTypeOf<{
			inserted_id?: bigint;
		}>();

		expectTypeOf<ColumnCanBe_Readonly<alwaysBuilder>>().toEqualTypeOf<false>();
		expectTypeOf<
			GeneratedColumn_CanBeGenerated<alwaysBuilder>
		>().toEqualTypeOf<false>();
		expectTypeOf<alwaysBuilder["generated"]>().toEqualTypeOf<"always">();
		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_id: bigint;
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should reject multiple generated calls on the same builder", () => {
		const builder = BigIntColumnBuilder().unique().generated();

		expectToThrowDrizzlidbError(() => {
			builder.generated();
		}, DrizzlidbErrorCodeEnum.SchemaInvalid);
	});

	it("should encode sortable bytes for indexed bigint columns", async () => {
		const builder = BigIntColumnBuilder().index({
			name: "value_idx",
		});
		const codec = builder[ColumnBuilderHelper_Config].codec;

		expect(codec).toBeDefined();
		if (!codec) {
			throw new Error("Expected bigint codec to be configured.");
		}

		const values = [
			-(20n ** 800n),
			-(2n ** 80n),
			-65536n,
			-256n,
			-2n,
			-1n,
			0n,
			1n,
			2n,
			255n,
			256n,
			65535n,
			65536n,
			2n ** 80n,
			20n ** 800n,
		];

		const encoded = await Promise.all(
			values.map(async (value) => {
				const bytes = await codec.toDb(value);
				if (!(bytes instanceof Uint8Array)) {
					throw new Error("Expected bigint codec to return Uint8Array.");
				}
				return {
					bytes,
					value,
				};
			}),
		);

		const sortedValues = [...encoded]
			.sort((left, right) => compareBytes(left.bytes, right.bytes))
			.map((item) => item.value);

		expect(sortedValues).toEqual(values);

		const roundTrip = await Promise.all(
			values.map(async (value) => codec.fromDb(await codec.toDb(value))),
		);
		expect(roundTrip).toEqual(values);
	});
});
