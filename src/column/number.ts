import { ColumnCostEnum, ColumnTypeEnum } from "@/shared/column";
import { getValueTypeName } from "@/shared/util";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { Column } from "./base";
import {
	type ApplyGeneratedStateToColumnBuilder,
	applyGeneratedStateToColumnBuilder,
	GENERATED_COLUMN_BUILDER_ERR_TEXT,
	type GeneratedColumnBuilder,
	type GeneratedColumnConfig,
	type GeneratedColumnMode,
	type GeneratedColumnState,
} from "./shared/generated";
import type { ColumnValidator } from "./shared/types/column-config";
import { ColumnWithEnumBuilder } from "./shared/with-enum";

interface NumberColumnState extends GeneratedColumnState {}

interface NumberColumnConfig extends GeneratedColumnConfig {}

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

const DEFAULT_NUMBER_VALIDATOR = [
	(v) =>
		(typeof v === "number" && !Number.isNaN(v)) ||
		`Expected a non-NaN number. Got '${v}' of type '${getValueTypeName(v)}'`,
] as const satisfies ColumnValidator[];

export class NumberColumnBuilder<
		const TState extends NumberColumnState = NumberColumnState,
	>
	extends ColumnWithEnumBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": NumberColumnConfig;
	readonly "~column": NumberColumn<string, string, TState>;

	constructor() {
		super();

		this["~cfg"] = { validators: DEFAULT_NUMBER_VALIDATOR };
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

	"~build"<
		TSelf extends NumberColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): NumberColumn<TTableName, TKey, TSelf["~state"]> {
		return new NumberColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

type NumberColumnDefaultState = Satisfies<
	{
		isIndexable: true;
		inputType: number;
		outputType: number;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	NumberColumnState
>;

export class NumberColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends NumberColumnState = NumberColumnState,
> extends Column<TTableName, TName, TState> {
	declare "~builder": NumberColumnBuilder<TState>;
	override "~cfg": NumberColumnConfig;
	override readonly "~rawCost" = ColumnCostEnum.Cheap;
	readonly "~type" = ColumnTypeEnum.Number;

	constructor(table: Table, name: TName, config: NumberColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

/** Creates a number column builder.
 *
 * If you want an auto-incrementing primary key, see `serial()`.
 */
export const number = (): NumberColumnBuilder<NumberColumnDefaultState> =>
	new NumberColumnBuilder();
