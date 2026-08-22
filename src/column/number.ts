import type { AdapterCompatibleValue } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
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

export class NumberColumnBuilder<
		const TState extends NumberColumnState = NumberColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": NumberColumnConfig = {};
	readonly "~column": NumberColumn<string, string, TState>;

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
	readonly "~type" = ColumnTypeEnum.Number;

	constructor(table: Table, name: TName, config: NumberColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(value: NonNullable<unknown>): AdapterCompatibleValue {
		if (value !== null) {
			if (typeof value !== "number")
				throw createValidationError(
					`Column '${this.name}' expects a number. Got ${typeof value}`,
					this.name,
				);

			if (Number.isNaN(value))
				throw createValidationError(
					"NaN is not allowed in number columns",
					this.name,
				);
		}

		return super["~check"](value);
	}
}

/** Creates a number column builder.
 *
 * If you want an auto-incrementing primary key, see `serial()`.
 */
export const number = (): NumberColumnBuilder<NumberColumnDefaultState> =>
	new NumberColumnBuilder();
