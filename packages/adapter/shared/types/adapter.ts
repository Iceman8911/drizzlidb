import type { ColumnTypeEnum } from "@repo/shared/column";
import type { TypedArray } from "type-fest";

export type AdapterPrimitiveValue = number | string | boolean | null | bigint;

export type AdapterBinaryValue = ArrayBuffer | TypedArray | Blob | File;

export type AdapterJsonValue =
	| AdapterPrimitiveValue
	| AdapterJsonValue[]
	| { [key: string]: AdapterJsonValue | AdapterJsonValue[] };

/** Anything natively cloneable by `structuredclone()` */
export type AdapterCompatibleValue =
	| AdapterPrimitiveValue
	| Date
	| RegExp
	| AdapterBinaryValue
	| AdapterCompatibleValue[]
	| AdapterJsonValue
	| { [key: string]: AdapterCompatibleValue }
	| Map<AdapterCompatibleValue, AdapterCompatibleValue>
	| Set<AdapterCompatibleValue>;

/** Any data types that should be indexable.
 *
 * The adapter layer may directly support these types or internally convert them to supported types
 */
export type AdapterValidKey =
	| string
	| number
	| boolean
	| bigint
	| Date
	| ArrayBuffer
	| TypedArray
	| AdapterValidKey[];

export type AdapterValidKeyEnum =
	| typeof ColumnTypeEnum.Bigint
	| typeof ColumnTypeEnum.Array
	| typeof ColumnTypeEnum.Boolean
	| typeof ColumnTypeEnum.Bytes
	| typeof ColumnTypeEnum.Date
	| typeof ColumnTypeEnum.Number
	// | typeof ColumnTypeEnum.Serial
	| typeof ColumnTypeEnum.String;

/** Returns all the indexable paths in an object.
 *
 * @example
 * type Paths = IdbTypeGetIndexablePaths<{ foo: string, bar: { baz: number } }> // ` 'foo' | 'bar.baz'`.
 */
export type GetIndexablePathsFromObject<T> = {
	[K in keyof T & string]: T[K] extends AdapterValidKey
		? K
		: T[K] extends object
			? `${K}.${GetIndexablePathsFromObject<T[K]>}`
			: never;
}[keyof T & string];

/** With an object type `{ foo: { bar: { baz: string } } }`, a path of `foo.bar.baz` should return a string type (foo["bar"]["baz"]) */
export type GetTypeAtPathInObject<
	TObject,
	TDotPath extends string,
> = TDotPath extends `${infer K}.${infer Rest}`
	? K extends keyof TObject
		? GetTypeAtPathInObject<TObject[K], Rest>
		: never
	: TDotPath extends keyof TObject
		? TObject[TDotPath]
		: never;
