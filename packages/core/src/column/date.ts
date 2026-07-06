import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface DateColumnState extends ColumnState {}

interface DateColumnConfig extends ColumnConfig {
	readonly type: typeof ColumnTypeEnum.Date;
}

const makeDate = { cb: () => new Date(), kind: "cb" } as const;

export class DateColumnBuilder<
	const TState extends DateColumnState = DateColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": DateColumnConfig;
	readonly "~column": DateColumn;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Date };
	}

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
		table: Table,
		key: TKey,
	): DateColumn<TKey, TSelf["~state"]> {
		return new DateColumn(table, key, this["~cfg"]);
	}
}

export class DateColumn<
	TName extends string = string,
	TState extends DateColumnState = DateColumnState,
> extends Column<TName, TState> {
	override "~cfg": DateColumnConfig;

	constructor(table: Table, name: TName, config: DateColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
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

export function date() {
	return new DateColumnBuilder<DateColumnDefaultState>();
}
export namespace date {
	export const type = ColumnTypeEnum.Date;
}
