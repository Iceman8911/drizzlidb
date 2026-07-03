import type { ColumnTypeEnum } from "@repo/shared/column";
import type { OrAll, TypedArray } from "type-fest";

export type MapDbTypeToColumnTypeEnum<TDbType> = TDbType extends string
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
