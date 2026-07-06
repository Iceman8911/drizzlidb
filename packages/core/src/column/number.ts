import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import type { Table } from "../table/table";
import { Column, ColumnBuilder } from "./base";
import {
	type ApplyGeneratedStateToColumnBuilder,
	applyGeneratedStateToColumnBuilder,
	GENERATED_COLUMN_BUILDER_ERR_TEXT,
	type GeneratedColumnBuilder,
	type GeneratedColumnConfig,
	type GeneratedColumnMode,
	type GeneratedColumnState,
} from "./shared/generated";

interface NumberColumnState extends GeneratedColumnState {}

interface NumberColumnConfig extends GeneratedColumnConfig {
	readonly type: typeof ColumnTypeEnum.Number;
}

let generatedLastAt = 0,
	generatedCounter = 0;

const generateNumber = (): number => {
	const now = Date.now();

	if (now === generatedLastAt) {
		generatedCounter++;
	} else {
		generatedLastAt = now;
		generatedCounter = 0;
	}

	return now * 1024 + generatedCounter;
};

export class NumberColumnBuilder<
		const TState extends NumberColumnState = NumberColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": NumberColumnConfig;
	readonly "~column": NumberColumn;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.Number };
	}

	generated<
		TSelf extends NumberColumnBuilder,
		TMode extends GeneratedColumnMode = "insert",
	>(
		this: TSelf,
		mode?: TMode,
	): ApplyGeneratedStateToColumnBuilder<TSelf, TMode>;

	generated(mode?: GeneratedColumnMode) {
		return applyGeneratedStateToColumnBuilder({
			builder: this,
			cb: generateNumber,
			err: `${GENERATED_COLUMN_BUILDER_ERR_TEXT} Or be set to autoincrement`,
			mode,
		});
	}

	"~build"<TSelf extends NumberColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): NumberColumn<TKey, TSelf["~state"]> {
		return new NumberColumn(table, key, this["~cfg"]);
	}
}

type NumberColumnDefaultState = Satisfies<
	{
		inputType: number;
		outputType: number;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	NumberColumnState
>;

/** Don't try indexing a column that may have the value of NaN */
export function number() {
	return new NumberColumnBuilder<NumberColumnDefaultState>();
}
export namespace number {
	export const type = ColumnTypeEnum.Number;
}

export class NumberColumn<
	TName extends string = string,
	TState extends NumberColumnState = NumberColumnState,
> extends Column<TName, TState> {
	override "~cfg": NumberColumnConfig;

	constructor(table: Table, name: TName, config: NumberColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
