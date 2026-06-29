import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Promisable } from "type-fest";
import type { Column } from "../base";
import type { ColumnConfig } from "./types/column-config";
import type { InferCombinedSelectTypeFromColumns } from "./types/column-helpers";

type ColumnArr = ReadonlyArray<Column>;

type Computation = ReturnType<NonNullable<ColumnConfig["computation"]>>;

/** For ergonomically creating type-safe computations. */
export class ColumnBuilderComputedCallbackArgBuilder<
	TComputedValueType = unknown,
	TDeps extends ColumnArr = readonly [],
> {
	#deps: ColumnArr = [];
	#cb: ((...deps: unknown[]) => unknown) | undefined;

	/** For manually building the computation to work around ts recursive issues when returning the builder instance as result of `columnBuilder().computed(builder => builder.from(Table.cols.foo).map(foo => foo +2))` since that blows up :p */
	static build(builder: ColumnBuilderComputedCallbackArgBuilder): Computation {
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
	): ColumnBuilderComputedCallbackArgBuilder<TComputedValueType, TNewDeps>;
	from(...deps: ColumnArr) {
		this.#deps = deps;

		return this;
	}

	/** Set the actual computed callback and build th. */
	map(
		cb: (
			...deps: InferCombinedSelectTypeFromColumns<TDeps>
		) => Promisable<TComputedValueType>,
	): this;
	map(cb: () => unknown) {
		this.#cb = cb;

		return this;
	}
}
