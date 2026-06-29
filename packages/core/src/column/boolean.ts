import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface BooleanColumnState extends ColumnState {}

interface BooleanColumnConfig extends ColumnConfig {
	readonly type: { readonly column: typeof ColumnTypeEnum.Boolean };
}

export class BooleanColumnBuilder<
	const TState extends BooleanColumnState = BooleanColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BooleanColumnConfig;

	constructor() {
		super();

		this["~cfg"] = { type: { column: ColumnTypeEnum.Boolean } };
	}

	"~build"<TSelf extends BooleanColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): BooleanColumn<TKey, TSelf["~state"]> {
		return new BooleanColumn(table, key, this["~cfg"]);
	}
}

type BooleanColumnDefaultState = Satisfies<
	{
		inputType: boolean;
		outputType: boolean;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	BooleanColumnState
>;

export const boolean = () =>
	new BooleanColumnBuilder<BooleanColumnDefaultState>();

export class BooleanColumn<
	TName extends string = string,
	TState extends BooleanColumnState = BooleanColumnState,
> extends Column<TName, TState> {
	override "~cfg": BooleanColumnConfig;

	constructor(table: Table, name: TName, config: BooleanColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
