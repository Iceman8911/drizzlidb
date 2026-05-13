/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Typr flexibilty stuff with generics> */
import type {
	And,
	Merge,
	OrAll,
	PartialDeep,
	Promisable,
	Tagged,
} from "type-fest";
import type { IdbType } from "../../shared/types/idb";
import type { Satisfies } from "../../shared/types/util";
import type { BaseColumnBuilder } from "../base";
import type { ColumnBuilderHelper } from "./column-builder-helpers";

/**
 * Utilities and shared type definitions used by column builders.
 *
 * Structure:
 * - `Shape`: core, canonical types representing column surfaces and state
 * - `Mutate`: helpers for manipulating builder state
 * - `Transition`: small partials that represent state transitions (e.g. `.nullable()`, `.readonly({})`)
 * - `Config`: computed/config helper types derived from `Shape`
 * - `Guards`: type-level predicates indicating whether a transition can be applied
 * - `Build`: helpers to apply `Transition` shapes to builders
 */
export namespace SharedColumnTypeUtil {
	export namespace Shape {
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
				dbType: IdbType.Compatible;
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
		export type BaseColumnStatePatch = PartialDeep<BaseColumnState>;

		/**
		 * DefaultColumnState: canonical default values for new columns.
		 * Used as the baseline when constructing builder default state.
		 */
		export type DefaultBaseColumnState = Satisfies<
			{
				other: {
					dbType: IdbType.Compatible;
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

	/**
	 * Mutate: helpers for creating and comparing partial/updated column state.
	 * These utilities are used to compute new builder state
	 * when applying chained builder methods.
	 */
	export namespace Mutate {
		export type SatisfiesPatch<
			TState extends Shape.BaseColumnState,
			TPatch extends Shape.BaseColumnStatePatch,
		> = TState extends TPatch ? true : false;

		export type ApplyPatchToState<
			TState extends Shape.BaseColumnState,
			TPatch extends Shape.BaseColumnStatePatch,
		> = {
			[K in keyof TState | keyof TPatch]: K extends keyof TPatch
				? K extends keyof TState
					? true extends And<
							TState[K] extends object ? true : false,
							TPatch[K] extends object ? true : false
						>
						? Merge<TState[K], TPatch[K]>
						: TPatch[K]
					: TPatch[K]
				: K extends keyof TState
					? TState[K]
					: never;
		};

		/**
		 * Replace a builder's compile-time state with `TPatch`, producing a new builder type used by chained API calls.
		 */
		export type WithPatch<
			TBuilder extends BaseColumnBuilder,
			TPatch extends Shape.BaseColumnStatePatch,
		> = Omit<TBuilder, typeof ColumnBuilderHelper.State> & {
			readonly [ColumnBuilderHelper.State]: ApplyPatchToState<
				TBuilder[ColumnBuilderHelper.State],
				TPatch
			>;
		};
	}

	/**
	 * Config: computed or convenience types that are derived from the
	 * `Shape` types (for example, configuration shapes and small checks).
	 */
	export namespace Config {
		export type HasPresence<
			TSurface extends Shape.ColumnSurface,
			TOption extends Shape.SurfacePresence,
		> = TSurface["presence"] extends TOption ? true : false;

		type MaybeNull<
			TType,
			TSurface extends Shape.ColumnSurface,
		> = true extends TSurface["nullable"] ? TType | null : NonNullable<TType>;

		/**
		 * Describes the runtime config shape stored on
		 * builders; it's derived from a `Shape.ColumnState` parameter.
		 */
		export type BaseColumnBuilder<
			TState extends Shape.BaseColumnState = Shape.BaseColumnState,
		> = Readonly<{
			/** If present, the column is mean to be an index */
			indexName?: string;
			// TODO: use idx over index
			/** All the paths to be indexed for the stored data type, if relevant */
			idxPaths?: string[];

			defaultVal?:
				| MaybeNull<
						TState["insertSurface"]["valueType"],
						TState["insertSurface"]
				  >
				| (() => Promisable<
						MaybeNull<
							TState["insertSurface"]["valueType"],
							TState["insertSurface"]
						>
				  >);
			updater?:
				| MaybeNull<
						TState["updateSurface"]["valueType"],
						TState["updateSurface"]
				  >
				| (() => Promisable<
						MaybeNull<
							TState["updateSurface"]["valueType"],
							TState["updateSurface"]
						>
				  >);
			validator?: Array<
				(
					val: MaybeNull<
						TState["insertSurface"]["valueType"],
						TState["insertSurface"]
					>,
				) => Promisable<boolean | string>
			>;
			computation?: () => Promisable<
				MaybeNull<TState["selectSurface"]["valueType"], TState["selectSurface"]>
			>;

			isNullable?: boolean;
			isUniqueIndex?: boolean;
			isPrimaryKey?: boolean;
			isReadonly?: boolean;
		}>;
	}

	/**
	 * Patch: canonical partials which represent small state transitions / patches that
	 * builder methods apply (e.g. `.nullable()`, `.readonly({})`, `.default({ value })`)
	 */
	export namespace Patch {
		type ColumnStatePatch<TPartial extends Shape.BaseColumnStatePatch> =
			TPartial;

		export type Computed = ColumnStatePatch<{
			insertSurface: {
				presence: "removed";
			};
			selectSurface: {
				presence: "required";
			};
			updateSurface: {
				presence: "removed";
			};
		}>;

		export type Nullable = ColumnStatePatch<{
			insertSurface: {
				nullable: true;
			};
			selectSurface: {
				nullable: true;
			};
			updateSurface: {
				nullable: true;
			};
		}>;

		export type Readonly = ColumnStatePatch<{
			selectSurface: {
				presence: "required";
			};
			updateSurface: {
				presence: "removed";
			};
		}>;

		export type Default = ColumnStatePatch<{
			insertSurface: {
				presence: "optional";
			};
			selectSurface: {
				presence: "required";
			};
		}>;

		export type Update = ColumnStatePatch<{
			selectSurface: {
				presence: "required";
			};
			updateSurface: {
				presence: "optional";
				hasUpdateVal: true;
			};
		}>;

		export type PrimaryIdx<TIdxName extends string = string> =
			ColumnStatePatch<{
				indexMeta: {
					isEnabled: true;
					isPrimaryKey: true;
					isUnique: true;
					name: TIdxName;
				};
				insertSurface: {
					nullable: false;
				};
				selectSurface: {
					presence: "required";
					nullable: false;
				};
				updateSurface: {
					nullable: false;
				};
			}>;

		export type RegularIndex<TIdxName extends string = string> =
			ColumnStatePatch<{
				indexMeta: { isEnabled: true; name: TIdxName };
			}>;

		export type UniqueIdx<TIdxName extends string = string> = ColumnStatePatch<{
			indexMeta: { isEnabled: true; isUnique: true; name: TIdxName };
			insertSurface: { nullable: false };
			selectSurface: {
				presence: "required";
				nullable: false;
			};
			updateSurface: {
				nullable: false;
			};
		}>;
	}

	/**
	 * Guards: type-level predicates used to decide whether a given
	 * operation is valid for a builder state (true = allowed, false = not allowed).
	 */
	export namespace CanBe {
		export type Computed<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.Computed> ? false : true;

		export type Nullable<TState extends Shape.BaseColumnState> =
			true extends OrAll<
				[
					Mutate.SatisfiesPatch<TState, Patch.Nullable>,
					Mutate.SatisfiesPatch<TState, Patch.UniqueIdx>,
					Mutate.SatisfiesPatch<TState, Patch.PrimaryIdx>,
				]
			>
				? false
				: true;

		export type Readonly<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.Readonly> ? false : true;

		export type Default<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.Default> ? false : true;

		export type Update<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.Update> ? false : true;

		export type PrimaryIndex<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.PrimaryIdx>
				? false
				: true;

		export type RegularIndex<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.RegularIndex>
				? false
				: true;

		export type UniqueIndex<TState extends Shape.BaseColumnState> =
			true extends Mutate.SatisfiesPatch<TState, Patch.UniqueIdx>
				? false
				: true;
	}

	/**
	 * Build: helpers that apply `Transition` shapes to `BaseColumnBuilder` types and
	 * produce new builder types used by the chained API.
	 */
	export namespace Build {
		/**
		 * Brand: apply a type-level brand to the builder's insertSurface/selectSurface/updateSurface
		 * types. This is a purely compile-time marker to help make types unique.
		 */
		export type Brand<
			TBuilder extends BaseColumnBuilder,
			TBrand extends string,
		> = Mutate.WithPatch<
			TBuilder,
			{
				insertSurface: {
					valueType: Tagged<
						TBuilder[ColumnBuilderHelper.State]["insertSurface"]["valueType"],
						TBrand
					>;
				};
				selectSurface: {
					valueType: Tagged<
						TBuilder[ColumnBuilderHelper.State]["selectSurface"]["valueType"],
						TBrand
					>;
				};
				updateSurface: {
					valueType: Tagged<
						TBuilder[ColumnBuilderHelper.State]["updateSurface"]["valueType"],
						TBrand
					>;
				};
			}
		>;

		export type Computed<TBuilder extends BaseColumnBuilder> = Mutate.WithPatch<
			TBuilder,
			Patch.Computed
		>;

		export type Default<TBuilder extends BaseColumnBuilder> = Mutate.WithPatch<
			TBuilder,
			Patch.Default
		>;

		export type RegularIdx<
			TBuilder extends BaseColumnBuilder,
			TIdxName extends string = string,
		> = Mutate.WithPatch<TBuilder, Patch.RegularIndex<TIdxName>>;

		export type Nullable<TBuilder extends BaseColumnBuilder> = Mutate.WithPatch<
			TBuilder,
			Patch.Nullable
		>;

		export type PrimaryIdx<
			TBuilder extends BaseColumnBuilder,
			TIdxName extends string = string,
		> = Mutate.WithPatch<TBuilder, Patch.PrimaryIdx<TIdxName>>;

		export type Readonly<TBuilder extends BaseColumnBuilder> = Mutate.WithPatch<
			TBuilder,
			Patch.Readonly
		>;

		export type Update<TBuilder extends BaseColumnBuilder> = Mutate.WithPatch<
			TBuilder,
			Patch.Update
		>;

		export type UniqueIdx<
			TBuilder extends BaseColumnBuilder,
			TIdxName extends string = string,
		> = Mutate.WithPatch<TBuilder, Patch.UniqueIdx<TIdxName>>;
	}

	/** Shared prop types for builder methods */
	export namespace Props {
		export type IndexBuilder<
			TName extends string,
			TDbType extends IdbType.Compatible,
		> = {
			name?: TName;
		} & (true extends And<
			// Require paths if the stored db type is an object and not directly indexable via idb
			TDbType extends object ? true : false,
			TDbType extends IdbType.DirectlyIndexable ? false : true
		>
			? {
					/** All the valid indexable keypaths in the object, e.g, a `Blob` has `size` and `type` as it's indexable properties.
					 */
					paths: IdbType.GetIndexablePaths<TDbType>[];
				}
			: {
					/** No valid paths available */
					paths?: never;
				});
	}
}
