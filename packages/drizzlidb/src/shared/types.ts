/** biome-ignore-all lint/suspicious/noExplicitAny: <generics> */
/** biome-ignore-all lint/complexity/noBannedTypes: <generics> */

import type { TypedArray } from "type-fest";

export type PromisfyMethodReturnType<TObj extends Record<string, unknown>> = {
	[K in keyof TObj]: TObj[K] extends (...args: unknown[]) => unknown
		? Promise<ReturnType<TObj[K]>>
		: TObj[K];
};

export type Satisfies<TNarrow extends TWide, TWide> = TNarrow;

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

export type Not<T extends boolean> = [T] extends [true] ? false : true;
