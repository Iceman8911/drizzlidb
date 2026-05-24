/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { Merge } from "type-fest";
import type { IdbTypeCompatible } from "../../../shared/types/idb";
import type { DeepPartial, Satisfies } from "../../../shared/types/util";

/**
 * ColumnShape: core, canonical types representing column surfaces and state
 */
export namespace ColumnShape {
	/**
	 * SurfacePresence indicates whether the property is present in the inferred object
	 * types for `insertSurface` / `selectSurface` / `updateSurface`.
	 */
	export type SurfacePresence = "required" | "optional" | "removed";

	/**
	 * ColumnSurface captures the compile-time contract for a single column
	 * in a particular usage (`insertSurface` | `selectSurface` | `updateSurface`).
	 */
	export interface ColumnSurface {
		/** If this column may receive, store and return `null`.
		 *
		 * Only relevant when `presence` !== "removed"
		 */
		nullable: boolean;

		/** If this column should be required, optional or completely removed entirely from it's inferred type object */
		presence: SurfacePresence;

		/** Relevant data type for the column */
		valueType: any;
	}

	/**
	 * ColumnState bundles the type-level configuration for a
	 * column across indexMeta/insertSurface/selectSurface/updateSurface contexts.
	 */
	export interface BaseColumnState {
		indexMeta: {
			isEnabled: boolean;
			isUnique: boolean;
			isPrimaryKey: boolean;
			name: string;
		};
		insertSurface: ColumnSurface;

		other: {
			/** What data type is persisted in idb */
			dbType: IdbTypeCompatible;
		};

		selectSurface: Merge<
			ColumnSurface,
			Satisfies<
				{
					presence: "required" | "optional";
				},
				Partial<ColumnSurface>
			>
		>;
		updateSurface: Merge<
			ColumnSurface,
			Satisfies<
				{
					presence: "removed" | "optional";
					/** Solely used to ensure `.update({ value })` doesn't repeat itself */
					hasUpdateVal: boolean;
				},
				Partial<ColumnSurface>
			>
		>;
	}

	/** Deep-partial convenience for `ColumnState`. */
	export type BaseColumnStatePatch = DeepPartial<BaseColumnState>;

	/**
	 * DefaultColumnState: canonical default values for new columns.
	 * Used as the baseline when constructing builder default state.
	 */
	export type DefaultBaseColumnState = Satisfies<
		{
			other: {
				dbType: IdbTypeCompatible;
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
		BaseColumnState
	>;
}
