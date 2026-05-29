/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type { AdapterValueCompatible } from "repo/column/shared/types/../../../../../adapter/shared/types/adapter";
import type { DeepPartial, Satisfies } from "repo/shared/types/util";
import type { Merge } from "type-fest";

/**
 * ColumnShape: core, canonical types representing column surfaces and state
 */
/**
 * SurfacePresence indicates whether the property is present in the inferred object
 * types for `insertSurface` / `selectSurface` / `updateSurface`.
 */
export type ColumnShape_SurfacePresence = "required" | "optional" | "removed";

/**
 * ColumnSurface captures the compile-time contract for a single column
 * in a particular usage (`insertSurface` | `selectSurface` | `updateSurface`).
 */
export interface ColumnShape_ColumnSurface {
	/** If this column may receive, store and return `null`.
	 *
	 * Only relevant when `presence` !== "removed"
	 */
	nullable: boolean;

	/** If this column should be required, optional or completely removed entirely from it's inferred type object */
	presence: ColumnShape_SurfacePresence;

	/** Relevant data type for the column */
	valueType: any;
}

/**
 * ColumnState bundles the type-level configuration for a
 * column across indexMeta/insertSurface/selectSurface/updateSurface contexts.
 */
export interface ColumnShape_BaseColumnState {
	indexMeta: {
		isEnabled: boolean;
		isUnique: boolean;
		isPrimaryKey: boolean;
		name: string;
	};
	insertSurface: ColumnShape_ColumnSurface;

	other: {
		/** What data type is persisted in idb */
		dbType: AdapterValueCompatible;
	};

	selectSurface: Merge<
		ColumnShape_ColumnSurface,
		Satisfies<
			{
				presence: "required" | "optional";
			},
			Partial<ColumnShape_ColumnSurface>
		>
	>;
	updateSurface: Merge<
		ColumnShape_ColumnSurface,
		Satisfies<
			{
				presence: "removed" | "optional";
				/** Solely used to ensure `.update({ value })` doesn't repeat itself */
				hasUpdateVal: boolean;
			},
			Partial<ColumnShape_ColumnSurface>
		>
	>;
}

/** Deep-partial convenience for `ColumnState`. */
export type ColumnShape_BaseColumnStatePatch =
	DeepPartial<ColumnShape_BaseColumnState>;

/**
 * DefaultColumnState: canonical default values for new columns.
 * Used as the baseline when constructing builder default state.
 */
export type ColumnShape_DefaultBaseColumnState = Satisfies<
	{
		other: {
			dbType: AdapterValueCompatible;
		};
		indexMeta: {
			isEnabled: false;
			name: string;
			isPrimaryKey: false;
			isUnique: false;
		};
		insertSurface: {
			nullable: false;
			presence: "required";
			valueType: any;
		};
		updateSurface: {
			nullable: false;
			presence: "optional";
			valueType: any;
			hasUpdateVal: false;
		};
		selectSurface: {
			nullable: false;
			presence: "required";
			valueType: any;
		};
	},
	ColumnShape_BaseColumnState
>;
