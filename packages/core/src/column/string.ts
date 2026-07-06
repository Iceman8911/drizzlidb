import { ColumnTypeEnum } from "@repo/shared/column";
import type { Satisfies } from "../shared/types/util";
import { getRandomUuid } from "../shared/util";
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
import type { PatchColumnBuilderState } from "./shared/types/column-build";

interface StringColumnState extends GeneratedColumnState {}

interface StringColumnConfig extends GeneratedColumnConfig {
	readonly type: typeof ColumnTypeEnum.String;
}

export class StringColumnBuilder<
		const TState extends StringColumnState = StringColumnState,
	>
	extends ColumnBuilder<TState>
	implements GeneratedColumnBuilder
{
	declare readonly "~state": TState;
	override readonly "~cfg": StringColumnConfig;
	readonly "~column": StringColumn;

	constructor() {
		super();

		this["~cfg"] = { type: ColumnTypeEnum.String };
	}

	/** Narrow string type to a union of literal values. */
	enum<
		TSelf extends StringColumnBuilder,
		const TValues extends ReadonlyArray<string>,
	>(
		this: TSelf,
		...values: TValues
	): PatchColumnBuilderState<
		TSelf,
		{ inputType: TValues[number]; outputType: TValues[number] },
		StringColumnState
	>;

	enum(...values: ReadonlyArray<string>) {
		if (values.length === 0)
			this["~throw"]("Enum values must be a non-empty array");

		this["~cfg"].validators = (this["~cfg"].validators ?? []).concat(
			(v) =>
				(typeof v === "string" && values.includes(v)) ||
				`Expected enum value from "${values.join(", ")}" Got: ${v}`,
		);

		return this;
	}

	generated<
		TSelf extends StringColumnBuilder,
		TMode extends GeneratedColumnMode = "insert",
	>(
		this: TSelf,
		mode?: TMode,
	): ApplyGeneratedStateToColumnBuilder<TSelf, TMode>;

	generated(mode?: GeneratedColumnMode) {
		return applyGeneratedStateToColumnBuilder({
			builder: this,
			cb: getRandomUuid,
			err: GENERATED_COLUMN_BUILDER_ERR_TEXT,
			mode,
		});
	}

	"~build"<TSelf extends StringColumnBuilder, TKey extends string>(
		this: TSelf,
		table: Table,
		key: TKey,
	): StringColumn<TKey, TSelf["~state"]> {
		return new StringColumn(table, key, this["~cfg"]);
	}
}

type StringColumnDefaultState = Satisfies<
	{
		inputType: string;
		outputType: string;
		insertMode: "required";
		isNullable: false;
		updateMode: "optional";
	},
	StringColumnState
>;

export class StringColumn<
	const TName extends string = string,
	TState extends StringColumnState = StringColumnState,
> extends Column<TName, TState> {
	override "~cfg": StringColumnConfig;

	constructor(table: Table, name: TName, config: StringColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}
export function string() {
	return new StringColumnBuilder<StringColumnDefaultState>();
}
export namespace string {
	export const type = ColumnTypeEnum.String;
}
