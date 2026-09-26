import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import { getValueTypeName } from "@/shared/util";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type {
	ColumnConfig,
	ColumnValidator,
} from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface DateColumnState extends ColumnState {}

interface DateColumnConfig extends ColumnConfig {}

const DEFAULT_DATE_VALIDATOR = [
	(v) =>
		(v instanceof Date && !Number.isNaN(v.getTime())) ||
		`Expected a valid Date. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

const makeDate = { cb: () => new Date(), kind: "cb" } as const;

export class DateColumnBuilder<
	const TState extends DateColumnState = DateColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": DateColumnConfig;
	readonly "~column": DateColumn<string, string, TState>;

	constructor() {
		super();
		this["~cfg"] = { validators: DEFAULT_DATE_VALIDATOR };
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

	"~build"<
		TSelf extends DateColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): DateColumn<TTableName, TKey, TSelf["~state"]> {
		return new DateColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

export class DateColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends DateColumnState = DateColumnState,
> extends Column<TTableName, TName, TState> {
	declare "~builder": DateColumnBuilder<TState>;
	override "~cfg": DateColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Average;
	readonly "~type" = ColumnTypeEnum.Date;

	constructor(table: Table, name: TName, config: DateColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

type DateColumnDefaultState = Satisfies<
	{
		isIndexable: true;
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
