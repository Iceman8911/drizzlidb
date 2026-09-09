import type { Column } from "../../base";
import type { ColumnCodec } from "../codec";
import type { ColumnBuilderComputedCallbackArgBuilder } from "../computed";

type ValueOrCallback =
	| { kind: "val"; val: unknown }
	| { kind: "cb"; cb: () => unknown };

export interface ColumnConfigComputation {
	/** Callback that is executed to get the column's value. */
	cb: (...depValues: unknown[]) => unknown;

	/** Dependent columns to derive values with */
	deps: ReadonlyArray<Column>;
}

export type ColumnValidator = (value: unknown) => boolean | string;

export interface ColumnConfig {
	/** An object of functions dictating data type transformations.
	 *
	 * Usually for supporting non-compatible or non-indexable data.
	 */
	codec?: ColumnCodec;

	computation?:
		| {
				state: "pending";

				/** To prevent reference errors, the callback is stored as is, till the table is built */
				cb: (builder: ColumnBuilderComputedCallbackArgBuilder) => void;
		  }
		| {
				state: "resolved";

				/** The resolved computation, available after the table is built. */
				config: ColumnConfigComputation;
		  };

	defaultVal?: ValueOrCallback;
	/** The finite set of values the column can hold, if narrowed.
	 *
	 * Useful for queries.
	 */
	enum?: ReadonlySet<unknown>;

	isNullable?: boolean;

	isReadonly?: boolean;

	updater?: ValueOrCallback;

	validators?: ReadonlyArray<ColumnValidator>;
}
