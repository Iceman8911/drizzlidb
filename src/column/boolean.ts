import type { AdapterCompatibleValue } from "@/adapter/shared";
import { ColumnTypeEnum } from "@/shared/column";
import { createValidationError } from "@/shared/error";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnCodec } from "./shared/codec";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface BooleanColumnState extends ColumnState {}

interface BooleanColumnConfig extends ColumnConfig {
	readonly codec: ColumnCodec<boolean, number>;
}

export class BooleanColumnBuilder<
	const TState extends BooleanColumnState = BooleanColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": BooleanColumnConfig = {
		codec: {
			decode: Boolean,
			encode: Number,
			indexedOnly: true,
			isDecoded: (val) => typeof val === "boolean",
		},
	};
	readonly "~column": BooleanColumn<string, TState>;

	"~build"<TSelf extends BooleanColumnBuilder, TKey extends string>(
		this: TSelf,
		table: string,
		key: TKey,
	): BooleanColumn<TKey, TSelf["~state"]> {
		return new BooleanColumn(table, key, this["~cfg"]);
	}
}

export class BooleanColumn<
	TName extends string = string,
	TState extends BooleanColumnState = BooleanColumnState,
> extends Column<TName, TState> {
	declare "~builder": BooleanColumnBuilder<TState>;
	override "~cfg": BooleanColumnConfig;
	readonly "~type" = ColumnTypeEnum.Boolean;

	constructor(table: string, name: TName, config: BooleanColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}

	override "~check"(
		value: NonNullable<unknown>,
		isColumnIndexed: boolean,
	): AdapterCompatibleValue {
		if (value !== null && typeof value !== "boolean")
			throw createValidationError(
				`Column '${this.name}' expects a boolean. Got ${typeof value}`,
				this.name,
			);

		return super["~check"](value, isColumnIndexed);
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

/** Creates a boolean column builder.
 *
 * While booleans aren't directly indexable, this builder than an internal codec for seamless converssion effectively providing indexability support
 */
export const boolean = (): BooleanColumnBuilder<BooleanColumnDefaultState> =>
	new BooleanColumnBuilder();
