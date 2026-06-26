/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type {
	AdapterCompatibleValue,
	AdapterValidKey,
	GetIndexablePathsFromObject,
} from "@repo/adapter/shared";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { And } from "type-fest";
/** Shared prop types for builder methods */
export type ColumnProps_IndexBuilder<
	TName extends string = string,
	TDbType extends AdapterCompatibleValue = AdapterCompatibleValue,
> = Array<
	{
		name?: TName;
	} & (true extends And<
		// Require paths if the stored db type is an object and not directly indexable via idb
		TDbType extends object ? true : false,
		TDbType extends AdapterValidKey ? false : true
	>
		? {
				/** Any the valid indexable keypaths in the object, e.g, a `Blob` has `size` and `type` as it's indexable properties.
				 */
				path: GetIndexablePathsFromObject<TDbType>;

				/** Data type at path */
				type: ColumnTypeEnum;
			}
		: // Handle array-like vals
			TDbType extends AdapterValidKey[]
			? {
					/** Any the valid indexable keypaths in the array (which is just `length`) */
					path?: GetIndexablePathsFromObject<TDbType>;

					/** Data type at path */
					type: [ColumnTypeEnum, ...ColumnTypeEnum[]];
				}
			: {
					/** No valid paths available */
					path?: never;

					/** Data type */
					type?: ColumnTypeEnum;
				})
>;
