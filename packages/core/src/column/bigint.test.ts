// biome-ignore-all lint/complexity/noBannedTypes: intentionally using {} for readonly column surface assertions
import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	DrizzlidbErrorCodeEnum,
	expectToThrowDrizzlidbError,
} from "@repo/error";
import { bigint } from "./bigint";
import { createTableMock } from "./shared/test";

describe(bigint.name, () => {
	it("should preserve the builder type", () => {
		const builder = bigint();

		type builder = (typeof builder)["~state"];

		expectTypeOf<
			builder["inputType"] & builder["outputType"]
		>().toEqualTypeOf<bigint>();
	});

	it("should allow generated bigint columns", () => {
		const onInsertBuilder = bigint()
			.unique({ name: "inserted_id_unique_idx" })
			.generated("insert");
		const alwaysBuilder = bigint()
			.generated("always")
			.unique({ name: "updated_id_unique_idx" });

		const onInsertConfig = onInsertBuilder["~cfg"];
		const alwaysConfig = alwaysBuilder["~cfg"];
		const onInsertColumn = onInsertBuilder["~build"](
			createTableMock(),
			"inserted_id",
		);
		const alwaysColumn = alwaysBuilder["~build"](
			createTableMock(),
			"updated_id",
		);

		expect(onInsertConfig.defaultVal?.kind).toBe("cb");
		expect(onInsertConfig.updater).toBeUndefined();
		expect(!!onInsertConfig.isReadonly).toBeFalse();
		expect(onInsertConfig.isGenerated).toBe("insert");

		expect(alwaysConfig.defaultVal?.kind).toBe("cb");
		expect(alwaysConfig.updater?.kind).toBe("cb");
		expect(alwaysConfig.isReadonly).toBeTrue();
		expect(alwaysConfig.isGenerated).toBe("always");

		type onInsertColumn = typeof onInsertColumn.$infer;
		type alwaysColumn = typeof alwaysColumn.$infer;

		expectTypeOf<onInsertColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<onInsertColumn["select"]>().toEqualTypeOf<{
			inserted_id: bigint;
		}>();
		expectTypeOf<onInsertColumn["update"]>().toEqualTypeOf<{
			inserted_id?: bigint;
		}>();

		expectTypeOf<alwaysColumn["insert"]>().toEqualTypeOf<{}>();
		expectTypeOf<alwaysColumn["select"]>().toEqualTypeOf<{
			updated_id: bigint;
		}>();
		expectTypeOf<alwaysColumn["update"]>().toEqualTypeOf<{}>();
	});

	it("should reject multiple generated calls on the same builder", () => {
		const builder = bigint().unique().generated();

		expectToThrowDrizzlidbError(() => {
			builder.generated();
		}, DrizzlidbErrorCodeEnum.InvalidSchema);
	});
});
