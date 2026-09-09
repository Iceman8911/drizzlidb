import { createInvalidSchemaError } from "@/shared/error";
import type { AtLeastOne } from "@/shared/types/util";
import { getValueTypeName } from "@/shared/util";
import { ColumnBuilder } from "../base";
import type { PatchColumnBuilderState } from "./types/column-build";
import type { ColumnConfig } from "./types/column-config";
import type { ColumnState } from "./types/column-shape";

export abstract class ColumnWithEnumBuilder<
	const TState extends ColumnState = ColumnState,
> extends ColumnBuilder<TState> {
	override "~cfg": ColumnConfig = {};

	/** Narrows the possible values for this column to the given set of values */
	enum<
		TSelf extends ColumnWithEnumBuilder,
		const TValues extends AtLeastOne<TState["inputType"]>,
		const TValue = TValues[number],
	>(
		this: TSelf,
		...values: TValues
	): PatchColumnBuilderState<
		TSelf,
		{ inputType: TValue; outputType: TValue },
		ColumnState
	>;
	enum(...values: ReadonlyArray<unknown>) {
		const config = this["~cfg"];

		if (config.enum)
			throw createInvalidSchemaError("Cannot call '.enum()' multiple times");

		const enumSet = new Set(values);

		config.enum = enumSet;

		config.validators = (config.validators ?? []).concat(
			(v) =>
				enumSet.has(v) ||
				`Expected enum value from "${[...enumSet].join(", ")}" Got: ${v} of type ${getValueTypeName(v)}`,
		);

		return this;
	}
}
