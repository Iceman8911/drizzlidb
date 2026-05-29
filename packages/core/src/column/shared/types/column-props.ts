/** biome-ignore-all lint/suspicious/noExplicitAny: <To make the column mode type wide enough> */
/** biome-ignore-all lint/complexity/noBannedTypes: <Type flexibilty stuff with generics> */

import type {
	AdapterValueCompatible,
	AdapterValueDirectlyIndexable,
	AdapterValueGetIndexablePaths,
} from "repo/column/shared/types/../../../../../adapter/shared/types/adapter";
import type { And } from "type-fest";
/** Shared prop types for builder methods */
export type ColumnProps_IndexBuilder<
	TName extends string,
	TDbType extends AdapterValueCompatible,
> = {
	name?: TName;
} & (true extends And<
	// Require paths if the stored db type is an object and not directly indexable via idb
	TDbType extends object ? true : false,
	TDbType extends AdapterValueDirectlyIndexable ? false : true
>
	? {
			/** All the valid indexable keypaths in the object, e.g, a `Blob` has `size` and `type` as it's indexable properties.
			 */
			paths: AdapterValueGetIndexablePaths<TDbType>[];
		}
	: {
			/** No valid paths available */
			paths?: never;
		});

export type ColumnProps_PrimaryIndexBuilder<
	TName extends string,
	TDbType extends AdapterValueCompatible,
> = {
	name?: TName;
} & (true extends And<
	// Require paths if the stored db type is an object and not directly indexable via idb
	TDbType extends object ? true : false,
	TDbType extends AdapterValueDirectlyIndexable ? false : true
>
	? {
			/** All the valid indexable keypaths in the object, e.g, a `Blob` has `size` and `type` as it's indexable properties.
			 */
			path: AdapterValueGetIndexablePaths<TDbType>;
		}
	: {
			/** No valid paths available */
			path?: never;
		});
