import { multiply } from "better-ts-enum/arithmetic";
import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

export const ColumnTypeEnum = MinimalEnumBuilder.new({ valueType: "key" })
	.$("Array")
	.$("Bigint")

	/** Typed Arrays, Data Views, Array Buffers */
	.$("Bytes")

	/** Blobs and Files */
	.$("Blob")
	.$("Boolean")
	.$("Custom")
	.$("Date")

	/** Arbitrary Json */
	.$("Json")
	.$("Number")
	.$("String")

	/** Integers that are auto-incrmeenting primary keys */
	.$("Serial")
	.build();
export type ColumnTypeEnum = typeof ColumnTypeEnum.$.infer.values;

export const ColumnCostEnum = MinimalEnumBuilder.new()
	.$("None")
	.$("Cheap", 1)
	.$((e) => ["Average", multiply(e.Cheap, 4)])
	.$((e) => ["Costly", multiply(e.Average, 3)])
	.$((e) => ["VeryCostly", multiply(e.Costly, 3)])
	.build();
export type ColumnCostEnum = typeof ColumnCostEnum.$.infer.values;
