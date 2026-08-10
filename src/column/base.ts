import type { Tagged } from "type-fest";
import type { AdapterCompatibleValue } from "@/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnTypeEnum } from "@/shared/column";
import {
	createInternalError,
	createInvalidSchemaError,
	createValidationError,
} from "@/shared/error";
import type { AtLeastTwo } from "@/shared/types/util";
import { isNotUndefined } from "../shared/util";
import type { ColumnLike } from "./shared/column-like";
import { ColumnBuilderComputedCallbackArgBuilder } from "./shared/computed";
import type { KeyPathableColumn } from "./shared/keypath";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

type InferInputType<TState extends ColumnState> =
	true extends TState["isNullable"]
		? TState["inputType"] | null
		: TState["inputType"];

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

		if (computation)
			throw createInvalidSchemaError("Builder already has a computation");

		if (this["~cfg"].defaultVal)
			throw createInvalidSchemaError(
				"Builders cannot have both computations and defaults",
			);

		if (this["~cfg"].updater)
			throw createInvalidSchemaError(
				"Builders cannot have both computations and updaters",
			);

		// To combat ts issues, we obtain the computation from the mutated internal state of the builder, rather than using the return value of `arg`, hence the fact that it returns `void`.
		const builder = new ColumnBuilderComputedCallbackArgBuilder();

		arg(builder);

		this["~cfg"].computation =
			ColumnBuilderComputedCallbackArgBuilder.build(builder);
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
			throw createInvalidSchemaError(
				"Cannot set a default for columns with computations",
			);

		if (isNotUndefined(defaultVal))
			throw createInvalidSchemaError("Builder already has a default");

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
		if (this["~cfg"].isNullable)
			throw createInvalidSchemaError("Builder is already nullable");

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
			throw createInvalidSchemaError(
				"Builders with updaters cannot be readonly",
			);

		if (this["~cfg"].isReadonly)
			throw createInvalidSchemaError("Builder is already readonly");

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
			throw createInvalidSchemaError("Cannot add updater to readonly builder");

		if (this["~cfg"].computation)
			throw createInvalidSchemaError(
				"Cannot add updater when a computation exists",
			);

		if (this["~cfg"].updater)
			throw createInvalidSchemaError(
				"Cannot add updater when one already exists",
			);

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

	/** Uses the given table reference to intialize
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

	/** Discriminant indicating the concrete column implementation.
	 */
	abstract readonly "~type": ColumnTypeEnum;

	// To prevent any instance that a column implmentation may non-explictly extend another structure-wise
	abstract "~builder": ColumnBuilder;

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
				throw createInternalError("A column cannot be converted to a number.");

			// for "string" and "default"
			default:
				return this.name;
		}
	}

	/**
	 * Returns a new column instance matching the right subclass of the caller
	 *
	 * @internal
	 */
	"~clone"<TSelf extends Column>(
		this: TSelf,
		table?: string,
		name?: string,
		config?: Partial<ColumnConfig>,
	): TSelf {
		const clonedColumn = new (this.constructor as typeof DummyColumn)(
			table ?? this.table,
			name ?? this.name,
			{ ...this["~cfg"], ...config },
		);

		return clonedColumn as TSelf;
	}

	/**
	 * @internal
	 * @throws DrizzlidbError ValidationError | ConstraintViolation | CodecError */
	"~onInsert"(value: unknown): AdapterCompatibleValue {
		const {
			"~cfg": { computation, defaultVal },
			name,
		} = this;

		if (computation) {
			if (isNotUndefined(value))
				throw createValidationError(
					`Column '${name}' is computed and cannot receive insert values`,
					name,
				);
			return;
		}

		const resolvedValue = isNotUndefined(value)
			? value
			: defaultVal
				? defaultVal.kind === "cb"
					? defaultVal.cb()
					: defaultVal.val
				: undefined;

		if (!isNotUndefined(resolvedValue))
			throw createValidationError(
				`Column '${name}' must receive defined input`,
				name,
			);

		return this["~check"](resolvedValue);
	}

	/**
	 *  @internal
	 *  @throws DrizzlidbError ValidationError | ConstraintViolation | CodecError */
	"~onUpdate"(value: unknown): AdapterCompatibleValue {
		const {
			"~cfg": { computation, isReadonly, updater },
			name,
		} = this;

		if (computation) {
			if (isNotUndefined(value))
				throw createValidationError(
					`Column '${name}' is computed and cannot receive update values`,
					name,
				);
			return;
		}

		if (isReadonly)
			throw createValidationError(`Column '${name}' is readonly`, name);

		const resolvedValue = isNotUndefined(value)
			? value
			: updater
				? updater.kind === "cb"
					? updater.cb()
					: updater.val
				: undefined;

		if (!isNotUndefined(resolvedValue)) return;

		return this["~check"](resolvedValue);
	}

	/** Validates then encodes a pre-resolved value (may be `null`).
	 * @internal
	 * @throws DrizzlidbError ValidationError | ConstraintViolation | CodecError */
	"~check"(value: NonNullable<unknown>): AdapterCompatibleValue {
		const {
			"~cfg": { codec, isNullable, validators = [] },
			name,
			table,
		} = this;

		if (value === null)
			if (!isNullable)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.ConstraintViolation,
					details: {
						column: { base: [name], conflicts: [] },
						kind: "nullability",
						table,
					},
					message: `Column '${name}' is not nullable`,
				});
			else return null;

		validators.forEach((validator, index) => {
			const res = validator(value);

			if (typeof res === "string") throw createValidationError(res, name);
			if (!res)
				throw createValidationError(
					`Column '${name}' failed validator at index '${index}'`,
					name,
				);
		});

		if (codec) {
			try {
				return codec.encode(value);
			} catch (e) {
				throw new DrizzlidbError({
					cause: e,
					code: DrizzlidbErrorCodeEnum.CodecError,
					details: { op: "encode" },
					message: `Column '${name}' codec encoding failed`,
				});
			}
		}

		return value;
	}

	// TODO: subclasses should override `~check` for fine-grained validation
}

// Solely for typecasting in the column cloner
class DummyColumn extends Column {
	declare readonly "~type": ColumnTypeEnum;
	"~builder": ColumnBuilder;
}

const isColumn = (arg: unknown): arg is Column => arg instanceof Column;

export const getColumnFromColumnLike = (
	columnLike: ColumnLike,
): Column | (Column & KeyPathableColumn) => {
	return isColumn(columnLike) ? columnLike : columnLike.column;
};

/** Returns the key path property if it exists */
export const getKeyPathFromColumnLike = (
	columnLike: ColumnLike,
): string | undefined => {
	if (!isColumn(columnLike)) return columnLike.keyPath;
};

/** If given a column, returns the columns name, else returns `${columnName}.${keyPath}` */
export const getFullKeyPathFromColumnLike = (columnLike: ColumnLike): string =>
	isColumn(columnLike)
		? columnLike.name
		: `${columnLike.column.name}.${columnLike.keyPath}`;

export const isColumnLikeIndexable = (columnLike: ColumnLike): boolean => {
	if (columnLike instanceof Column) {
		const {
			"~type": type,
			"~cfg": { codec },
		} = columnLike;

		switch (type) {
			case ColumnTypeEnum.Array:
			case ColumnTypeEnum.Number:
			case ColumnTypeEnum.String:
			case ColumnTypeEnum.Serial:
			case ColumnTypeEnum.Bytes:
			case ColumnTypeEnum.Date:
				return true;
			case ColumnTypeEnum.Boolean:
			case ColumnTypeEnum.Bigint:
				// Booleans and bigints are only indexable if their codecs are present
				return !!codec;
			case ColumnTypeEnum.Blob:
			case ColumnTypeEnum.Custom:
			case ColumnTypeEnum.Json:
				return false;
			default:
				throw DrizzlidbError.fromNever(type);
		}
	}
	// Key paths in column-likes are constrained to natively indexable types so we can assume they're true (as long as the user doesn't forgoe typescript to do nonsense)
	else return true;
};

export const areColumnLikesEqual = (
	...[firstColumnLike, ...otherColumnLikes]: AtLeastTwo<ColumnLike>
): boolean => {
	const firstColumnId = getColumnFromColumnLike(firstColumnLike).id;
	const firstColumnKeyPath = getKeyPathFromColumnLike(firstColumnLike);

	for (const otherColumnLike of otherColumnLikes) {
		const otherColumnId = getColumnFromColumnLike(otherColumnLike).id;

		if (firstColumnId !== otherColumnId) return false;

		const otherColumnKeyPath = getKeyPathFromColumnLike(otherColumnLike);

		if (firstColumnKeyPath !== otherColumnKeyPath) return false;
	}

	return true;
};
