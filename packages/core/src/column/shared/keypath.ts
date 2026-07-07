import type {
	AdapterCompatibleValue,
	AdapterValidKeyEnum,
	GetIndexablePathsFromObject,
	GetTypeAtPathInObject,
} from "@repo/adapter/shared";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { OrAll, TypedArray } from "type-fest";
import type { Column } from "../base";

export interface ColumnWithKeyPath {
	column: Column & KeyPathableColumn;

	/** Typically used for indexes or queries */
	keyPath: string;

	/** Intended Data to store at the key path */
	type: AdapterValidKeyEnum;
}

/** Either a column or an object containing a column and it's keypath and data type at the keypath  */
export type ColumnLike = Column | ColumnWithKeyPath;

export interface KeyPathableColumn {
	/** Validates a given idb-style keypath on the type level
	 *
	 * @returns an object containing both the column and keypath
	 */
	keyPath(keyPath: string): ColumnWithKeyPath;
}

type MapOutputTypeToColumnTypeEnum<TType> = TType extends string
	? typeof ColumnTypeEnum.String
	: TType extends number
		? typeof ColumnTypeEnum.Number
		: TType extends boolean
			? typeof ColumnTypeEnum.Boolean
			: TType extends bigint
				? typeof ColumnTypeEnum.Bigint
				: TType extends Date
					? typeof ColumnTypeEnum.Date
					: true extends OrAll<
								[
									TType extends TypedArray ? true : false,
									TType extends ArrayBuffer ? true : false,
									TType extends DataView ? true : false,
								]
							>
						? typeof ColumnTypeEnum.Bytes
						: // Give up since the other types are irrelevant
							never;

/** For a given object like `{ foo: string, bar: { baz: number } }`, it will return { "foo": ColumnTypeEnum.String, "bar.baz": ColumnTypeEnum.Number } */
export type GetRecordOfIndexablePathsAndTypes<
	TObj extends AdapterCompatibleValue,
> = {
	[K in GetIndexablePathsFromObject<TObj>]: MapOutputTypeToColumnTypeEnum<
		GetTypeAtPathInObject<TObj, K>
	>;
};

/** A mapping of key paths to an enum member representing the data type to be stored there */
export type KeyPathTypeRecord = Partial<Record<string, AdapterValidKeyEnum>>;
