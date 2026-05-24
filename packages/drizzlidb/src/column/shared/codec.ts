import type { Promisable } from "type-fest";
import { DEFAULT_COLUMN_BUILDER_CONFIG } from "../base";
import type { ColumnConfig } from "./types/column-config";
import type { ColumnShape } from "./types/column-shape";

export interface CodecColumnBuilderCodecProp<
	TState extends ColumnShape.BaseColumnState,
> {
	fromDb(
		val: TState["other"]["dbType"],
	): Promisable<TState["selectSurface"]["valueType"]>;
	toDb(
		val: TState["selectSurface"]["valueType"],
	): Promisable<TState["other"]["dbType"]>;
}

export type CodecColumnBuilderConfig<
	TState extends ColumnShape.BaseColumnState = ColumnShape.BaseColumnState,
	TRequired extends boolean = true,
> = ColumnConfig.BaseColumnBuilder<TState> &
	(true extends TRequired
		? {
				codec: CodecColumnBuilderCodecProp<TState>;
			}
		: {
				codec?: CodecColumnBuilderCodecProp<TState>;
			});

export const CodecColumnBuilderDefaultConfig = {
	...DEFAULT_COLUMN_BUILDER_CONFIG,
	codec: {
		fromDb: (val) => JSON.parse(JSON.stringify(val)),
		toDb: JSON.stringify,
	},
} as const satisfies CodecColumnBuilderConfig;
