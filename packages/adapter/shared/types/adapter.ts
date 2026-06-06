import type { TypedArray } from "type-fest";

export type AdapterValuePrimitive = number | string | boolean | null | bigint;

export type AdapterValueBinary = ArrayBuffer | TypedArray | Blob | File;

export type AdapterValueJson =
	| AdapterValuePrimitive
	| AdapterValueJson[]
	| { [key: string]: AdapterValueJson | AdapterValueJson[] };

/** Anything natively cloneable by `structuredclone()` */
export type AdapterValueCompatible =
	| AdapterValuePrimitive
	| Date
	| RegExp
	| AdapterValueBinary
	| AdapterValueCompatible[]
	| AdapterValueJson
	| { [key: string]: AdapterValueCompatible }
	| Map<AdapterValueCompatible, AdapterValueCompatible>
	| Set<AdapterValueCompatible>;

/** Anything directly indexable by the storage layer */
export type AdapterValueDirectlyIndexable =
	| string
	| number
	| Date
	| ArrayBuffer
	| TypedArray
	| AdapterValueDirectlyIndexable[];

/** Returns all the indexable paths in an object.
 *
 * @example
 * type Paths = IdbTypeGetIndexablePaths<{ foo: string, bar: { baz: number } }> // ` 'foo' | 'bar.baz'`.
 */
export type AdapterValueGetIndexablePaths<T> = {
	[K in keyof T & string]: T[K] extends AdapterValueDirectlyIndexable
		? K
		: T[K] extends object
			? `${K}.${AdapterValueGetIndexablePaths<T[K]>}`
			: never;
}[keyof T & string];

/** With an object type `{ foo: { bar: { baz: string } } }`, a path of `foo.bar.baz` should return a string type (foo["bar"]["baz"]) */
export type AdapterValueGetTypeAtPathInObject<
	TObject,
	TDotPath extends string,
> = TDotPath extends `${infer K}.${infer Rest}`
	? K extends keyof TObject
		? AdapterValueGetTypeAtPathInObject<TObject[K], Rest>
		: never
	: TDotPath extends keyof TObject
		? TObject[TDotPath]
		: never;
