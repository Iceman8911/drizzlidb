/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */
import type { And } from "type-fest";
import type { IdbType } from "../../../shared/types/idb";

/** Shared prop types for builder methods */
export namespace ColumnProps {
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

	export type PrimaryIndexBuilder<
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
				path: IdbType.GetIndexablePaths<TDbType>;
			}
		: {
				/** No valid paths available */
				path?: never;
			});
}
