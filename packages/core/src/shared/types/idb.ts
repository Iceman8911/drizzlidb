import type { TypedArray } from "type-fest";

export type IdbTypePrimitive = number | string | boolean | null | bigint;

export type IdbTypeBinary = ArrayBuffer | TypedArray | Blob | File;

export type IdbTypeJson =
	| IdbTypePrimitive
	| IdbTypeJson[]
	| { [key: string]: IdbTypeJson | IdbTypeJson[] };

/** Anything natively cloneable by `structuredclone()` */
export type IdbTypeCompatible =
	| IdbTypePrimitive
	| Date
	| RegExp
	| IdbTypeBinary
	| IdbTypeCompatible[]
	| IdbTypeJson
	| { [key: string]: IdbTypeCompatible }
	| Map<IdbTypeCompatible, IdbTypeCompatible>
	| Set<IdbTypeCompatible>;

/** Anything directly indexable by indexedDB */
export type IdbTypeDirectlyIndexable =
	| string
	| number
	| Date
	| ArrayBuffer
	| TypedArray
	| IdbTypeDirectlyIndexable[];

/** Returns all the indexable paths in an object.
 *
 * @example
 * type Paths = IdbTypeGetIndexablePaths<{ foo: string, bar: { baz: number } }> // ` 'foo' | 'bar.baz'`.
 */
export type IdbTypeGetIndexablePaths<T> = {
	[K in keyof T & string]: T[K] extends IdbTypeDirectlyIndexable
		? K
		: T[K] extends object
			? `${K}.${IdbTypeGetIndexablePaths<T[K]>}`
			: never;
}[keyof T & string];
