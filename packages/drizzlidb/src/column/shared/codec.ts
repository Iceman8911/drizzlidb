import type { Promisable } from "type-fest";
import { DEFAULT_COLUMN_BUILDER_CONFIG } from "../base";
import type { SharedColumnTypeUtil } from "./types";

export namespace CodecColumnBuilderUtil {
	interface CodecConfigProp<
		TState extends SharedColumnTypeUtil.Shape.BaseColumnState,
	> {
		fromDb(
			val: TState["other"]["dbType"],
		): Promisable<TState["selectSurface"]["valueType"]>;
		toDb(
			val: TState["selectSurface"]["valueType"],
		): Promisable<TState["other"]["dbType"]>;
	}

	export type Config<
		TState extends
			SharedColumnTypeUtil.Shape.BaseColumnState = SharedColumnTypeUtil.Shape.BaseColumnState,
		TRequired extends boolean = true,
	> = SharedColumnTypeUtil.Config.BaseColumnBuilder<TState> &
		(true extends TRequired
			? {
					codec: CodecConfigProp<TState>;
				}
			: {
					codec?: CodecConfigProp<TState>;
				});

	export const DefaultConfig = {
		...DEFAULT_COLUMN_BUILDER_CONFIG,
		codec: {
			fromDb: (val) => JSON.parse(JSON.stringify(val)),
			toDb: JSON.stringify,
		},
	} as const satisfies Config;
}
