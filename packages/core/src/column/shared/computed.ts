import type { BaseColumn } from "repo/column/base";
import {
	DrizzlidbError,
	DrizzlidbErrorCodeEnum,
} from "repo/column/shared/../../../../error/index";
import type { ColumnHelper_MapColumnsToSelectValues } from "repo/column/shared/column-helpers";
import type { ColumnConfig_BaseColumnBuilder } from "repo/column/shared/types/column-config";
import type { Promisable } from "type-fest";

type ColumnArr = ReadonlyArray<BaseColumn>;

type Computation = ReturnType<
	NonNullable<ColumnConfig_BaseColumnBuilder["computation"]>
>;

/** For ergonomically creating type-safe computations. */
export class ColumnComputedCallbackArgBuilder<
	TComputedValueType = unknown,
	TDeps extends ColumnArr = readonly [],
> {
	#deps: ColumnArr = [];
	#cb: ((...deps: never[]) => unknown) | undefined;

	/** For manually building the computation to work around ts recursive issues when returning the builder instance as result of `columnBuilder().computed(builder => builder.from(Table.cols.foo).map(foo => foo +2))` since that blows up :p */
	static build(builder: ColumnComputedCallbackArgBuilder): Computation {
		if (!builder.#cb)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InternalError,
				message:
					"Missing callback for computation result. Did you forget to call `.map()`?",
			});

		return { cb: builder.#cb, deps: builder.#deps };
	}

	/** Declare the computed dependencies here. */
	from<TNewDeps extends ColumnArr>(
		...deps: TNewDeps
	): ColumnComputedCallbackArgBuilder<TComputedValueType, TNewDeps> {
		this.#deps = deps;

		return this as never;
	}

	/** Set the actual computed callback and build th. */
	map(
		cb: (
			...deps: ColumnHelper_MapColumnsToSelectValues<TDeps>
		) => Promisable<TComputedValueType>,
	): this {
		this.#cb = cb;

		return this;
	}
}
