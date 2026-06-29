import type {
	AdapterValidKey,
	GetIndexablePathsFromObject,
	GetTypeAtPathInObject,
} from "@repo/adapter/shared";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { And, OrAll, TypedArray } from "type-fest";

type MapDbTypeToColumnTypeEnum<TDbType> = TDbType extends string
	? typeof ColumnTypeEnum.String
	: TDbType extends number
		? typeof ColumnTypeEnum.Number
		: TDbType extends boolean
			? typeof ColumnTypeEnum.Boolean
			: TDbType extends bigint
				? typeof ColumnTypeEnum.Bigint
				: TDbType extends Date
					? typeof ColumnTypeEnum.Date
					: true extends OrAll<
								[
									TDbType extends TypedArray ? true : false,
									TDbType extends ArrayBuffer ? true : false,
									TDbType extends DataView ? true : false,
									TDbType extends Blob ? true : false,
								]
							>
						? typeof ColumnTypeEnum.Binary
						: // Give up
							ColumnTypeEnum;

// : TDbType extends Array<unknown>
// 	? typeof ColumnTypeEnum.Array
// 	: TDbType extends JsonValue
// 		? typeof ColumnTypeEnum.Json
// 		: typeof ColumnTypeEnum.Custom;

/** Describes the function argument shape for most index-based column builder methods  */
export type ColumnBuilderIdxArgs<TType = never> = Array<
	{
		name?: string;
	} & (true extends And<
		// Require paths if the stored db type is an object and not directly indexable via idb
		TType extends object ? true : false,
		TType extends AdapterValidKey ? false : true
	>
		? {
				/** Any the valid indexable keypaths in the object, e.g, a `Blob` has `size` and `type` as it's indexable properties.
				 */
				path: GetIndexablePathsFromObject<TType>;

				/** Data type at path */
				type: MapDbTypeToColumnTypeEnum<
					GetTypeAtPathInObject<TType, GetIndexablePathsFromObject<TType>>
				>;
			}
		: // Handle array-like vals
			TType extends AdapterValidKey[]
			? {
					/** Any the valid indexable keypaths in the array (which is just `length`) */
					path?: "length";

					/** Data type at path */
					type: ColumnTypeEnum[];
				}
			: {
					/** No valid paths available */
					path?: never;

					/** Data type */
					type?: MapDbTypeToColumnTypeEnum<TType>;
				})
>;
