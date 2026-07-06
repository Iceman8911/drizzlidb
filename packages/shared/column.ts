import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

export const LIBRARY_NAME = "drizzlidb";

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
