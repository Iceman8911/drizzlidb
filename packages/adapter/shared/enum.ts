import { BasicEnumBuilder } from "better-ts-enum/basic-enum";

export const AdapterKeyTypeEnum = BasicEnumBuilder.new()
	.$("Number", 1)
	.$("Boolean")
	.$("String")
	.$("Date")
	.$("Array")
	.$("Bigint")
	.$("Binary")
	.build();
export type AdapterKeyTypeEnum = typeof AdapterKeyTypeEnum.$.infer.values;
