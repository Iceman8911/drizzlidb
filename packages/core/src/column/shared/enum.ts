import type { ColumnTypeEnum } from "@repo/shared/column";
import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

export const ColumnIndexTypeEnum = MinimalEnumBuilder.new()
	.$("NA")
	.$("Index")
	.$("MultiEntry")
	.$("Primary")
	.$("Unique")
	.$("CompositeIndex")
	// Unused
	// .$("CompositeMultiEntry")
	.$("CompositePrimary")
	.$("CompositeUnique")
	.build();
export type ColumnIndexTypeEnum = typeof ColumnIndexTypeEnum.$.infer.values;
export type NonCompositeColumnIndexTypeEnum =
	| typeof ColumnIndexTypeEnum.Index
	| typeof ColumnIndexTypeEnum.Primary
	| typeof ColumnIndexTypeEnum.Unique
	| typeof ColumnIndexTypeEnum.MultiEntry;
export type CompositeColumnIndexTypeEnum =
	| typeof ColumnIndexTypeEnum.CompositeIndex
	| typeof ColumnIndexTypeEnum.CompositePrimary
	| typeof ColumnIndexTypeEnum.CompositeUnique;

export type PrimitiveLikeColumnType =
	| typeof ColumnTypeEnum.Bigint
	| typeof ColumnTypeEnum.Boolean
	| typeof ColumnTypeEnum.Date
	| typeof ColumnTypeEnum.Number
	| typeof ColumnTypeEnum.String;
