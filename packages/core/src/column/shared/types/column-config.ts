import type { StorageSchemaColumnType } from "@repo/adapter/base";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { Column } from "../../base";

type ValueOrCallback =
	| { kind: "val"; val: unknown }
	| { kind: "cb"; cb: () => unknown };

export type ColumnInputType = StorageSchemaColumnType;

export interface ColumnConfig {
	computation?: () => {
		/** Dependent columns to derive values with */
		deps: ReadonlyArray<Column>;

		/** Callback that is executed to get the column's value. */
		cb: (...depValues: unknown[]) => unknown;
	};

	defaultVal?: ValueOrCallback;

	isNullable?: boolean;

	isReadonly?: boolean;

	/** Column data type
	 *
	 * Should be overriden as `required` in sub class implementations.
	 */
	type?: ColumnTypeEnum;

	updater?: ValueOrCallback;

	validators?: ReadonlyArray<(val: unknown) => boolean | string>;
}
