export const LIBRARY_NAME = "drizzlidb";

const getInternalName = <T extends string>(suffix: T) =>
	`__${LIBRARY_NAME}_internal_${suffix}` as const;

export const TableMetatableName = getInternalName("TableMetatable");
export const ColumnMetatableName = getInternalName("ColumnMetatable");
