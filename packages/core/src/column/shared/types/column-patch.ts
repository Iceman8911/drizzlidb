/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { ColumnShape_BaseColumnStatePatch } from "repo/column/shared/types/column-shape";

/**
 * ColumnPatch: canonical partials which represent small state transitions / patches
 */
type ColumnPatch_ColumnStatePatch<
	TPartial extends ColumnShape_BaseColumnStatePatch,
> = TPartial;

export type ColumnPatch_Computed = ColumnPatch_ColumnStatePatch<{
	insertSurface: { presence: "removed" };
	selectSurface: { presence: "required" };
	updateSurface: { presence: "removed" };
}>;

export type ColumnPatch_Nullable = ColumnPatch_ColumnStatePatch<{
	insertSurface: { nullable: true };
	selectSurface: { nullable: true };
	updateSurface: { nullable: true };
}>;

export type ColumnPatch_Readonly = ColumnPatch_ColumnStatePatch<{
	selectSurface: { presence: "required" };
	updateSurface: { presence: "removed" };
}>;

export type ColumnPatch_Default = ColumnPatch_ColumnStatePatch<{
	insertSurface: { presence: "optional" };
	selectSurface: { presence: "required" };
}>;

export type ColumnPatch_Update = ColumnPatch_ColumnStatePatch<{
	selectSurface: { presence: "required" };
	updateSurface: { presence: "optional"; hasUpdateVal: true };
}>;

export type ColumnPatch_PrimaryIdx<TIdxName extends string = string> =
	ColumnPatch_ColumnStatePatch<{
		indexMeta: {
			isEnabled: true;
			isPrimaryKey: true;
			isUnique: true;
			name: TIdxName;
		};
		insertSurface: { nullable: false };
		selectSurface: { presence: "required"; nullable: false };
		updateSurface: { nullable: false };
	}>;

export type ColumnPatch_RegularIndex<TIdxName extends string = string> =
	ColumnPatch_ColumnStatePatch<{
		indexMeta: { isEnabled: true; name: TIdxName };
	}>;

export type ColumnPatch_UniqueIdx<TIdxName extends string = string> =
	ColumnPatch_ColumnStatePatch<{
		indexMeta: { isEnabled: true; isUnique: true; name: TIdxName };
		insertSurface: { nullable: false };
		selectSurface: { presence: "required"; nullable: false };
		updateSurface: { nullable: false };
	}>;
