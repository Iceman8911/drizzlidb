/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { Promisable } from "type-fest";
import type { BaseColumn } from "../../base";
import type { ColumnShape } from "./column-shape";

/**
 * ColumnConfig: computed or convenience types derived from ColumnShape
 */
export namespace ColumnConfig {
	export type HasPresence<
		TSurface extends ColumnShape.ColumnSurface,
		TOption extends ColumnShape.SurfacePresence,
	> = TSurface["presence"] extends TOption ? true : false;

	type MaybeNull<
		TType,
		TSurface extends ColumnShape.ColumnSurface,
	> = true extends TSurface["nullable"] ? TType | null : NonNullable<TType>;

	/**
	 * Describes the runtime config shape stored on
	 * builders; it's derived from a `Shape.ColumnState` parameter.
	 */
	export type BaseColumnBuilder<
		TState extends ColumnShape.BaseColumnState = ColumnShape.BaseColumnState,
	> = Partial<
		Readonly<{
			/** If present, the column is mean to be an index */
			indexName: string;
			// TODO: use idx over index
			/** All the paths to be indexed for the stored data type, if relevant.
			 *
			 * If this is a primary column, only the first path will be used, and it will be used to create the primary key. If this is an index column, all paths will be used to create index keys.
			 *
			 * This is NOT used for creating composite indexes; those are done on the table level.
			 */
			idxPaths: string[];

			defaultVal:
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
			updater:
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
			validator: Array<
				(
					val: MaybeNull<
						TState["insertSurface"]["valueType"],
						TState["insertSurface"]
					>,
				) => Promisable<boolean | string>
			>;
			computation: () => {
				/** Dependent columns to derive values with */
				deps: ReadonlyArray<BaseColumn>;

				/** Callback that is executed to get the column's value. */
				cb: (
					...depValues: never[]
				) => Promisable<
					MaybeNull<
						TState["selectSurface"]["valueType"],
						TState["selectSurface"]
					>
				>;
			};

			isNullable: boolean;
			isUniqueIndex: boolean;
			isPrimaryKey: boolean;
			isReadonly: boolean;
		}>
	>;
}
