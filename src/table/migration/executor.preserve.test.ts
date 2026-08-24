import { describe, expect, it } from "bun:test";
import { bigint, boolean } from "@/column";
import type { Column } from "@/column/base";
import { ColumnTypeEnum } from "@/shared/column";
import { shouldPreserveIndexForAlteredColumnInMigration } from "./executor";
import testUtils from "./test-utils";

describe("shouldPreserveIndexForAlteredColumnInMigration type matrix", () => {
	const cases = [
		{
			expected: true,
			label: "string → string",
			newT: ColumnTypeEnum.String,
			oldT: ColumnTypeEnum.String,
		},
		{
			expected: true,
			label: "number → number",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: true,
			label: "date → date",
			newT: ColumnTypeEnum.Date,
			oldT: ColumnTypeEnum.Date,
		},
		{
			expected: true,
			label: "bytes → bytes",
			newT: ColumnTypeEnum.Bytes,
			oldT: ColumnTypeEnum.Bytes,
		},
		{
			expected: true,
			label: "array → array",
			newT: ColumnTypeEnum.Array,
			oldT: ColumnTypeEnum.Array,
		},
		{
			expected: false,
			label: "number → string",
			newT: ColumnTypeEnum.String,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "string → number",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.String,
		},
		{
			expected: false,
			label: "number → array (multiEntry flip)",
			newT: ColumnTypeEnum.Array,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "array → number (multiEntry degrade)",
			newT: ColumnTypeEnum.Number,
			oldT: ColumnTypeEnum.Array,
		},
		{
			expected: false,
			label: "number → json",
			newT: ColumnTypeEnum.Json,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "number → custom",
			newT: ColumnTypeEnum.Custom,
			oldT: ColumnTypeEnum.Number,
		},
		{
			expected: false,
			label: "json → json",
			newT: ColumnTypeEnum.Json,
			oldT: ColumnTypeEnum.Json,
		},
		{
			expected: false,
			label: "custom → custom",
			newT: ColumnTypeEnum.Custom,
			oldT: ColumnTypeEnum.Custom,
		},
		{
			expected: false,
			label: "boolean → boolean (non-indexable)",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: false,
			label: "bigint → bigint (non-indexable)",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
		{
			expected: false,
			label: "blob → blob",
			newT: ColumnTypeEnum.Blob,
			oldT: ColumnTypeEnum.Blob,
		},
	] as const;

	for (const { label, oldT, newT, expected } of cases) {
		it(label, () => {
			expect(
				shouldPreserveIndexForAlteredColumnInMigration(
					testUtils.builtColumn(oldT),
					testUtils.builtColumn(newT),
				),
			).toBe(expected);
		});
	}

	it("drops when the new column becomes computed, regardless of type equality", () => {
		expect(
			shouldPreserveIndexForAlteredColumnInMigration(
				testUtils.builtColumn(ColumnTypeEnum.String),
				testUtils.builtColumn(ColumnTypeEnum.String, true),
			),
		).toBe(false);
	});
});

describe("shouldPreserveIndexForAlteredColumnInMigration codec", () => {
	const buildIndexable = (type: ColumnTypeEnum): Column =>
		type === ColumnTypeEnum.Boolean
			? testUtils.buildColumn(boolean({ indexable: true }))
			: testUtils.buildColumn(bigint({ indexable: true }));

	const cases = [
		{
			expected: true,
			label: "boolean(indexable) → boolean(indexable)",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: true,
			label: "bigint(indexable) → bigint(indexable)",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
		{
			expected: false,
			label: "boolean(indexable) → boolean()",
			newT: ColumnTypeEnum.Boolean,
			oldT: ColumnTypeEnum.Boolean,
		},
		{
			expected: false,
			label: "bigint(indexable) → bigint()",
			newT: ColumnTypeEnum.Bigint,
			oldT: ColumnTypeEnum.Bigint,
		},
	] as const;

	for (const { label, oldT, newT, expected } of cases) {
		it(label, () => {
			expect(
				shouldPreserveIndexForAlteredColumnInMigration(
					buildIndexable(oldT),
					expected ? buildIndexable(newT) : testUtils.builtColumn(newT),
				),
			).toBe(expected);
		});
	}
});
