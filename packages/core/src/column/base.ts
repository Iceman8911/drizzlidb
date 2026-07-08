import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { Tagged } from "type-fest";
import { createInternalError } from "../shared/error";
import { isNotUndefined } from "../shared/util";
import { ColumnBuilderComputedCallbackArgBuilder } from "./shared/computed";
import type { ColumnLike } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type {
	InferColumnInsertTypeAsObject,
	InferColumnSelectTypeAsObject,
	InferColumnUpdateTypeAsObject,
} from "./shared/types/column-helpers";
import type { ColumnState } from "./shared/types/column-shape";

type InferInputType<TState extends ColumnState> =
	true extends TState["isNullable"]
		? TState["inputType"] | null
		: TState["inputType"];

// TODO: add @throws jsdoc to the memebrs

/** Do not add private or protected properties to this or it's sub classes since it messes up with inference.
 *
 * @internal
 *
 */
export abstract class ColumnBuilder<
	const TState extends ColumnState = ColumnState,
> {
	/** Every extended column builder should fill this with the right built column type
	 *
	 * @internal
	 */
	abstract readonly "~column": Column;

	/**
	 * @internal
	 */
	readonly "~cfg": ColumnConfig;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly "~state": TState;

	constructor() {
		this["~cfg"] = {};
	}

	/** Brand the columns type for better uniqueness.
	 *
	 * Runtime-only.
	 */
	brand<const TBrand extends string, TSelf extends ColumnBuilder>(
		this: TSelf,
		_brand: TBrand,
	): PatchColumnBuilderState<
		TSelf,
		{
			inputType: Tagged<TSelf["~state"]["inputType"], TBrand>;
			outputType: Tagged<TSelf["~state"]["outputType"], TBrand>;
		}
	>;
	brand() {
		return this;
	}

	/** Creates a "fake" column computed from columns of the same table.
	 *
	 * The column will be removed from it's `insert` and `update` types entirely, and cannot be nullable.
	 *
	 * Implictly makes the column readonly.
	 *
	 * NOTE: DO NOT USE COLUMNS FROM OTHER TABLES, LEST UNDEFINED BEHAVIOUR OCCUR
	 *
	 */
	computed<TSelf extends ColumnBuilder>(
		this: TSelf,
		arg: (
			builder: ColumnBuilderComputedCallbackArgBuilder<
				InferInputType<TSelf["~state"]>
			>,
		) => void,
	): PatchColumnBuilderState<
		TSelf,
		{ insertMode: "absent"; updateMode: "absent" }
	>;
	computed(arg: (builder: ColumnBuilderComputedCallbackArgBuilder) => void) {
		const { computation } = this["~cfg"];

		if (computation) this["~throw"]("Builder already has a computation");

		if (this["~cfg"].defaultVal)
			this["~throw"]("Builders cannot have both computations and defaults");

		if (this["~cfg"].updater)
			this["~throw"]("Builders cannot have both computations and updaters");

		// To combat ts issues, we obtain the computation from the mutated internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const fn = () => {
			const builder = new ColumnBuilderComputedCallbackArgBuilder();

			arg(builder);

			return ColumnBuilderComputedCallbackArgBuilder.build(builder);
		};

		this["~cfg"].computation = fn;
		this["~cfg"].isReadonly = true;

		return this;
	}

	/** Set a default value or a callback that produces a value for the cell for `insert`s that don't provide a value.
	 *
	 * Differs from `.update()` in the sense that it is only applied on `insert`s to the relevant column, assuming a value wasn't explictly provided by the input.
	 *
	 * The column will be optional in it's `insert` type.
	 *
	 */
	default<TSelf extends ColumnBuilder>(
		this: TSelf,
		cbOrVal:
			| InferInputType<TSelf["~state"]>
			| (() => InferInputType<TSelf["~state"]>),
	): PatchColumnBuilderState<TSelf, { insertMode: "optional" }>;
	default(cbOrVal: unknown | (() => unknown)) {
		const { computation, defaultVal } = this["~cfg"];

		if (isNotUndefined(computation))
			this["~throw"]("Cannot set a default for columns with computations");

		if (isNotUndefined(defaultVal))
			this["~throw"]("Builder already has a default");

		this["~cfg"].defaultVal =
			typeof cbOrVal === "function"
				? { cb: cbOrVal as () => unknown, kind: "cb" }
				: { kind: "val", val: cbOrVal };

		return this;
	}

	/** Explicitly denotes that the column can receive `null` values. */
	nullable<TSelf extends ColumnBuilder>(
		this: TSelf,
	): PatchColumnBuilderState<TSelf, { isNullable: true }>;
	nullable() {
		if (this["~cfg"].isNullable) this["~throw"]("Builder is already nullable");

		this["~cfg"].isNullable = true;

		return this;
	}

	/** Prevents modifications to this column after `insert`s.
	 *
	 * The column will be removed entirely from its `update` types.
	 */
	readonly<TSelf extends ColumnBuilder>(
		this: TSelf,
	): PatchColumnBuilderState<TSelf, { updateMode: "absent" }>;
	readonly() {
		if (this["~cfg"].updater)
			this["~throw"]("Builders with updaters cannot be readonly");

		if (this["~cfg"].isReadonly) this["~throw"]("Builder is already readonly");

		this["~cfg"].isReadonly = true;

		return this;
	}

	/** `Update`s the cell when the row is updated without providing a respective value.
	 *
	 * Differs from `.default()` in the sense that it is only applied on `update`s to the relevant column, assuming a value wasn't explictly provided by the input.
	 *
	 * The column will be optional in it's `insert` type.
	 */
	update<TSelf extends ColumnBuilder>(
		this: TSelf,
		cbOrVal:
			| InferInputType<TSelf["~state"]>
			| (() => InferInputType<TSelf["~state"]>),
	): PatchColumnBuilderState<TSelf, { updateMode: "optional" }>;
	update(cbOrVal: unknown | (() => unknown)) {
		if (this["~cfg"].isReadonly)
			this["~throw"]("Cannot add updater to readonly builder");

		if (this["~cfg"].computation)
			this["~throw"]("Cannot add updater when a computation exists");

		if (this["~cfg"].updater)
			this["~throw"]("Cannot add updater when one already exists");

		this["~cfg"].updater =
			typeof cbOrVal === "function"
				? { cb: cbOrVal as () => unknown, kind: "cb" }
				: { kind: "val", val: cbOrVal };

		return this;
	}

	/** Validates inputs during inserts and updates.
	 *
	 * @param fns validator functions. Return `true` if successful, `false` if unsuccessful, or a `string` for a custom error message
	 */
	validate<TSelf extends ColumnBuilder>(
		this: TSelf,
		...fns: ReadonlyArray<
			(val: InferInputType<TSelf["~state"]>) => boolean | string
		>
	): TSelf;
	validate(...fns: ReadonlyArray<(val: unknown) => boolean | string>) {
		this["~cfg"].validators = (this["~cfg"].validators ?? []).concat(fns);

		return this;
	}

	/** Uses the given table reference to intializ
	 *
	 * @param tableRef Reference to the table instance needed to build the column
	 * @param key Prop name of the column from the table
	 *
	 * @internal
	 */
	abstract "~build"(
		table: string,
		key: string,
	): // If `string` extends name, it means it wasn't directly supplied / the actual name isn't important for the context so we fall back to the one from the key
	Column;

	/** @internal */
	"~throw"(err: string) {
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidSchema,
			message: err,
		});
	}
}

export type ColumnId = Tagged<string, "column-id">;

/** Finalized column state
 *
 * @internal
 */
export abstract class Column<
	TName extends string = string,
	TState extends ColumnState = ColumnState,
> {
	readonly id: ColumnId;

	declare $inferInsert: InferColumnInsertTypeAsObject<
		Column<typeof this.name, TState>
	>;
	declare $inferSelect: InferColumnSelectTypeAsObject<
		Column<typeof this.name, TState>
	>;
	declare $inferUpdate: InferColumnUpdateTypeAsObject<
		Column<typeof this.name, TState>
	>;

	/** @internal */
	declare "~state": TState;

	/** @internal */
	"~cfg": ColumnConfig;

	constructor(
		/** The name of the table this column belongs to */
		readonly table: string,
		readonly name: TName,
		config: ColumnConfig,
	) {
		this["~cfg"] = config;
		this.id = `table:[${this.table}]_column:[${this.name}]` as ColumnId;
	}

	toString(): string {
		return this.name;
	}

	[Symbol.toPrimitive](hint: string) {
		switch (hint) {
			case "number":
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InternalError,
					message: "A column cannot be converted to a number.",
				});

			// for "string" and "default"
			default:
				return this.name;
		}
	}
}

const isColumn = (arg: unknown): arg is Column => arg instanceof Column;

export const getColumnFromColumnLike = (columnLike: ColumnLike): Column => {
	return isColumn(columnLike) ? columnLike : columnLike.column;
};

/** Returns the key path property if it exists */
export const getKeyPathFromColumnLike = (
	columnLike: ColumnLike,
): string | undefined => {
	if (!isColumn(columnLike)) return columnLike.keyPath;
};

export const getTypeFromColumnLike = (
	columnLike: ColumnLike,
): ColumnTypeEnum => {
	if (isColumn(columnLike)) {
		const { type } = columnLike["~cfg"];

		if (!type)
			throw createInternalError(
				`Column '${columnLike.name}' is missing it's type. This is likely an oversight with abstract class overrides`,
			);

		return type;
	}

	return columnLike.type;
};

/** If given a column, returns the columns name, else returns `${columnName}.${keyPath}` */
export const getFullKeyPathFromColumnLike = (columnLike: ColumnLike): string =>
	isColumn(columnLike)
		? columnLike.name
		: `${columnLike.column.name}.${columnLike.keyPath}`;
