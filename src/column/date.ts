import type { AdapterCompatibleValue } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Satisfies } from "../shared/types/util";
import { getValueTypeName } from "../shared/util";

import { Column, ColumnBuilder } from "./base";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface DateColumnState extends ColumnState {}

interface DateColumnConfig extends ColumnConfig {}

const makeDate = { cb: () => new Date(), kind: "cb" } as const;

export class DateColumnBuilder<
	const TState extends DateColumnState = DateColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": DateColumnConfig = {};
	readonly "~column": DateColumn<string, TState>;

	/** Like `.default({ value })` but uses the current date. */
	defaultNow<TSelf extends DateColumnBuilder>(
		this: TSelf,
	): PatchColumnBuilderState<TSelf, { insertMode: "optional" }>;

	defaultNow() {
		this["~cfg"].defaultVal = makeDate;

		return this;
	}

	/** Like `.update({ value })` but uses the current date. */
	updateNow<TSelf extends DateColumnBuilder>(
		this: TSelf,
	): PatchColumnBuilderState<TSelf, { updateMode: "optional" }>;

	updateNow() {
		this["~cfg"].updater = makeDate;

		return this;
	}

	"~build"<TSelf extends DateColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): DateColumn<TKey, TSelf["~state"]> {
		return new DateColumn(table, key, this["~cfg"]);
	}
}

export class DateColumn<
	TName extends string = string,
	TState extends DateColumnState = DateColumnState,
> extends Column<TName, TState> {
	declare "~builder": DateColumnBuilder<TState>;
	override "~cfg": DateColumnConfig;
	readonly "~type" = ColumnTypeEnum.Date;

	constructor(table: string, name: TName, config: DateColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(
		value: NonNullable<unknown>,
		isColumnIndexed: boolean,
	): AdapterCompatibleValue {
		const { name } = this;
		if (value !== null) {
			if (!(value instanceof Date))
				throw createValidationError(
					`Column '${name}' expects a Date instance. Got ${getValueTypeName(value)}`,
					name,
				);

			if (Number.isNaN(value.getTime()))
				throw createValidationError(
					`Column '${name}' received an invalid Date`,
					name,
				);
		}

		return super["~check"](value, isColumnIndexed);
	}
}

type DateColumnDefaultState = Satisfies<
	{
		inputType: Date;
		outputType: Date;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	DateColumnState
>;

/** Creates a date column builder. */
export const date = (): DateColumnBuilder<DateColumnDefaultState> =>
	new DateColumnBuilder();
