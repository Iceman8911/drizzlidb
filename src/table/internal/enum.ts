import { BasicEnumBuilder } from "better-ts-enum/basic-enum";
import { LIBRARY_NAME } from "@/shared/constants";

export const InternalTableEnum = BasicEnumBuilder.new({
	prefix: `__${LIBRARY_NAME}__internal_table_`,
	valueType: "key",
})
	.$("TableMeta")
	.build();
export type InternalTableEnum = typeof InternalTableEnum.$.infer.values;
