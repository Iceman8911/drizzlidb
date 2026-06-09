import { BasicEnumBuilder } from "better-ts-enum/basic-enum";

export const AdapterKeyTypeEnum = BasicEnumBuilder.new()
	.$("Number", 1)
	.$("String")
	.$("Date")
	.$("Array")
	.$("Binary")
	.build();
export type AdapterKeyTypeEnum = typeof AdapterKeyTypeEnum.$.infer.values;
