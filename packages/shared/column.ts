import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

export const LIBRARY_NAME = "drizzlidb";

export const ColumnTypeEnum = MinimalEnumBuilder.new({ valueType: "key" })
	.$("Array")
	.$("Bigint")
	.$("Binary")
	.$("Boolean")
	.$("Custom")
	.$("Date")
	.$("Json")
	.$("Number")
	.$("String")
	.build();
export type ColumnTypeEnum = typeof ColumnTypeEnum.$.infer.values;
