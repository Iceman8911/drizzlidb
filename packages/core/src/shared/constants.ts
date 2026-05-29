import { LIBRARY_NAME } from "@repo/shared/constants";

const getInternalName = <T extends string>(suffix: T) =>
	`__${LIBRARY_NAME}_internal_${suffix}` as const;

export const TableMetatableName = getInternalName("TableMetatable");
export const ColumnMetatableName = getInternalName("ColumnMetatable");
