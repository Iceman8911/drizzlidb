import type { TypedArray } from "type-fest";

export namespace IndexedDbType {
	export type Primitive = number | string | boolean | null | bigint;

	export type Binary = ArrayBuffer | TypedArray | Blob | File;

	export type Json = Primitive | Json[] | { [key: string]: Json | Json[] };

	/** Anything natively cloneable by `structuredclone()` */
	export type Compatible =
		| Primitive
		| Date
		| RegExp
		| Binary
		| Compatible[]
		| Json
		| { [key: string]: Compatible }
		| Map<Compatible, Compatible>
		| Set<Compatible>;

	/** Anything directly indexable by indexedDB */
	export type DirectlyIndexable =
		| string
		| number
		| Date
		| ArrayBuffer
		| TypedArray
		| DirectlyIndexable[];

	/** Returns all the indexable paths in an object.
	 *
	 * @example
	 * type Paths = GetIndexablePaths<{ foo: string, bar: { baz: number } }> // ` 'foo' | 'bar.baz'`.
	 */
	export type GetIndexablePaths<T> = {
		[K in keyof T & string]: T[K] extends DirectlyIndexable
			? K
			: T[K] extends object
				? `${K}.${GetIndexablePaths<T[K]>}`
				: never;
	}[keyof T & string];
}
export type IndexedDbLikeAdapter = typeof indexedDB;
