/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { ColumnShape } from "./column-shape";

/**
 * ColumnPatch: canonical partials which represent small state transitions / patches
 */
export namespace ColumnPatch {
	type ColumnStatePatch<TPartial extends ColumnShape.BaseColumnStatePatch> =
		TPartial;

	export type Computed = ColumnStatePatch<{
		insertSurface: { presence: "removed" };
		selectSurface: { presence: "required" };
		updateSurface: { presence: "removed" };
	}>;

	export type Nullable = ColumnStatePatch<{
		insertSurface: { nullable: true };
		selectSurface: { nullable: true };
		updateSurface: { nullable: true };
	}>;

	export type Readonly = ColumnStatePatch<{
		selectSurface: { presence: "required" };
		updateSurface: { presence: "removed" };
	}>;

	export type Default = ColumnStatePatch<{
		insertSurface: { presence: "optional" };
		selectSurface: { presence: "required" };
	}>;

	export type Update = ColumnStatePatch<{
		selectSurface: { presence: "required" };
		updateSurface: { presence: "optional"; hasUpdateVal: true };
	}>;

	export type PrimaryIdx<TIdxName extends string = string> = ColumnStatePatch<{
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

	export type RegularIndex<TIdxName extends string = string> =
		ColumnStatePatch<{ indexMeta: { isEnabled: true; name: TIdxName } }>;

	export type UniqueIdx<TIdxName extends string = string> = ColumnStatePatch<{
		indexMeta: { isEnabled: true; isUnique: true; name: TIdxName };
		insertSurface: { nullable: false };
		selectSurface: { presence: "required"; nullable: false };
		updateSurface: { nullable: false };
	}>;
}
