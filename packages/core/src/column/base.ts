import { normalizeKeyPath } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Tagged } from "type-fest";
import { getRandomUuid, isNotUndefined } from "../shared/util";
import type { TableCompositeIdxObject } from "../table/composite-index-callback";
import type { Table } from "../table/table";
import { ColumnBuilderComputedCallbackArgBuilder } from "./shared/computed";
import {
	ColumnIndexTypeEnum,
	type CompositeColumnIndexTypeEnum,
	type NonCompositeColumnIndexTypeEnum,
} from "./shared/enum";
import type { PatchColumnBuilderState } from "./shared/types/column-build";
import type {
	ColumnConfig,
	ColumnConfigIdxData,
} from "./shared/types/column-config";
import type {
	InferColumnInsertTypeAsObject,
	InferColumnSelectTypeAsObject,
	InferColumnUpdateTypeAsObject,
} from "./shared/types/column-helpers";
import type { ColumnBuilderIdxArgs } from "./shared/types/column-props";
import type { ColumnState } from "./shared/types/column-shape";

type InferinputType<TState extends ColumnState> =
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
	/** Keep this as a one-level flat object.
	 *
	 * @internal
	 */
	readonly "~cfg": ColumnConfig;

	/** Randomly generated string used for creating default index names.
	 *
	 * @internal
	 */
	readonly "~rand": string;

	/** Type-level only generic state. Use this over `TGenerics`.
	 *
	 * @internal
	 */
	declare readonly "~state": TState;

	constructor() {
		this["~rand"] = getRandomUuid();
		//@ts-expect-error This will be overriden and set properly in sub classes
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
				InferinputType<TSelf["~state"]>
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
			| InferinputType<TSelf["~state"]>
			| (() => InferinputType<TSelf["~state"]>),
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

	/** Creates an index for this column for fast querying.
	 *
	 *
	 */
	index<TSelf extends ColumnBuilder>(
		this: TSelf,
		...idxArgs: ColumnBuilderIdxArgs<TSelf["~state"]["outputType"]>
	): TSelf;
	index(...idxArgs: ColumnBuilderIdxArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Index,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	/** Explicitly denotes that the column can receive `null` values.
	 *
	 */
	nullable<TSelf extends ColumnBuilder>(
		this: TSelf,
	): PatchColumnBuilderState<TSelf, { isNullable: true }>;
	nullable() {
		if (this["~cfg"].isNullable) this["~throw"]("Builder is already nullable");

		if (this["~getIdxType"](ColumnIndexTypeEnum.Primary))
			this["~throw"]("Primary key builders cannot be nullable");

		this["~cfg"].isNullable = true;

		return this;
	}

	/** Denotes that this column should be the primary key of a table.
	 *
	 * Implictly creates a unique index for this column.
	 *
	 */
	primary<TSelf extends ColumnBuilder>(
		this: TSelf,
		...idxArgs: ColumnBuilderIdxArgs<TSelf["~state"]["outputType"]>
	): TSelf;
	primary(...idxArgs: ColumnBuilderIdxArgs) {
		if (this["~cfg"].isNullable)
			this["~throw"]("Nullable builders cannot be primary keys");

		if (this["~getIdxType"](ColumnIndexTypeEnum.Primary))
			this["~throw"]("Builder is already a primary key");

		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Primary,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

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
			| InferinputType<TSelf["~state"]>
			| (() => InferinputType<TSelf["~state"]>),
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

	/** Enforces that values in this column must be unique.
	 *
	 * Implictly creates an index for this column.
	 *
	 */
	unique<TSelf extends ColumnBuilder>(
		this: TSelf,
		...idxArgs: ColumnBuilderIdxArgs<TSelf["~state"]["outputType"]>
	): TSelf;
	unique(...idxArgs: ColumnBuilderIdxArgs) {
		const idxsToAdd = this["~normalizeIdxArgs"](
			idxArgs as never,
			ColumnIndexTypeEnum.Unique,
		);

		this["~cfg"].idxs = (this["~cfg"].idxs ?? []).concat(idxsToAdd);

		return this;
	}

	/** Validates inputs during inserts and updates.
	 *
	 * @param fns validator functions. Return `true` if successful, `false` if unsuccessful, or a `string` for a custom error message
	 */
	validate<TSelf extends ColumnBuilder>(
		this: TSelf,
		...fns: ReadonlyArray<
			(val: InferinputType<TSelf["~state"]>) => boolean | string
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
		table: Table,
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

	/** @internal */
	"~getIdxType"(
		idxType: NonCompositeColumnIndexTypeEnum,
	): ColumnConfigIdxData | undefined {
		return this["~cfg"].idxs?.find((idx) => idx.type === idxType);
	}

	/** @internal */
	"~normalizeIdxArgs"(
		idxArgs: Omit<ColumnBuilderIdxArgs[number], "type">[],
		type: NonCompositeColumnIndexTypeEnum,
	): ColumnConfigIdxData[] {
		// `idxArgs` can be empty since it comes from rest params. In such case, default to a single regular/primary/unique index
		const resolvedArgs = idxArgs.length
			? idxArgs
			: [{ path: undefined as never }];

		return resolvedArgs.map(({ path, name }) => {
			const normalizedPath = path ? normalizeKeyPath(path) : undefined;
			const normalizedName =
				name ??
				`${this["~rand"]}${normalizedPath ? `_${normalizedPath}` : ""}${type === ColumnIndexTypeEnum.Primary ? "_primary" : type === ColumnIndexTypeEnum.Unique ? "_unique" : "_regular"}_idx`;

			const existingIdxData = this["~cfg"].idxs?.find(
				(idx) => idx.path === normalizedPath,
			);

			if (isNotUndefined(existingIdxData))
				this["~throw"](
					`An index named '${normalizedName}' with path '${normalizedPath}' already exists and cannot be replaced`,
				);

			return {
				name: normalizedName,
				path: normalizedPath,
				type: type,
			};
		});
	}
}

export type ColumnId = Tagged<string, "column-id">;

type CompositeIdxData = Omit<TableCompositeIdxObject, "type">;

type ColumnIndexType =
	| {
			type: NonCompositeColumnIndexTypeEnum;
			name: string;
			path?: string;
	  }
	| {
			type: CompositeColumnIndexTypeEnum;
			idxs: ReadonlyArray<CompositeIdxData>;
	  };

/** Finalized column state
 *
 * @internal
 */
export abstract class Column<
	TName extends string = string,
	TState extends ColumnState = ColumnState,
> {
	readonly id: ColumnId;

	declare $infer: {
		insert: InferColumnInsertTypeAsObject<Column<TName, TState>>;
		select: InferColumnSelectTypeAsObject<Column<TName, TState>>;
		update: InferColumnUpdateTypeAsObject<Column<TName, TState>>;
	};

	/** @internal */
	declare "~state": TState;

	/** @internal */
	"~cfg": ColumnConfig;

	constructor(
		readonly table: Table,
		readonly name: TName,
		config: ColumnConfig,
	) {
		this["~cfg"] = config;
		this.id = `table:[${this.table.name}]_column:[${this.name}]` as ColumnId;
	}

	/**
	 * Returns all the indexes a specific column has.
	 *
	 * In most cases there'd only be a single entry
	 *
	 * @param path Optional path for object-based data like `File`
	 *
	 * @internal
	 */
	"~getIdxTypes"(path?: string): ReadonlyArray<ColumnIndexType> {
		const idxTypes: ColumnIndexType[] = [];

		const { idxs } = this["~cfg"];

		if (idxs) {
			const matchingIdxEntry = idxs.find((idx) => idx.path === path);

			if (matchingIdxEntry) {
				switch (matchingIdxEntry.type) {
					case ColumnIndexTypeEnum.Index:
					case ColumnIndexTypeEnum.Primary:
					case ColumnIndexTypeEnum.Unique:
					case ColumnIndexTypeEnum.MultiEntry:
						idxTypes.push(matchingIdxEntry);
						break;
					default:
						throw DrizzlidbError.fromNever(matchingIdxEntry.type);
				}
			}
		}

		// Check for composites
		const compositeIdxs = this.table["~compositeIdxMap"].get(this.id);

		if (compositeIdxs?.length) {
			const primaryIdxData: CompositeIdxData[] = [],
				uniqueIdxData: CompositeIdxData[] = [],
				regularIdxData: CompositeIdxData[] = [];

			for (const idx of compositeIdxs) {
				switch (idx.type) {
					case ColumnIndexTypeEnum.CompositePrimary:
						primaryIdxData.push(idx);
						break;
					case ColumnIndexTypeEnum.CompositeUnique:
						uniqueIdxData.push(idx);
						break;
					case ColumnIndexTypeEnum.CompositeIndex:
						regularIdxData.push(idx);
						break;
					default:
						throw DrizzlidbError.fromNever(idx.type);
				}
			}

			if (primaryIdxData.length)
				idxTypes.push({
					idxs: primaryIdxData,
					type: ColumnIndexTypeEnum.CompositePrimary,
				});

			if (uniqueIdxData.length)
				idxTypes.push({
					idxs: uniqueIdxData,
					type: ColumnIndexTypeEnum.CompositeUnique,
				});

			if (regularIdxData.length)
				idxTypes.push({
					idxs: regularIdxData,
					type: ColumnIndexTypeEnum.CompositeIndex,
				});
		}

		return idxTypes;
	}

	/**
	 * Returns the single best index usable for directly querying this column,
	 * or `undefined` if no such index exists (the caller must fall back to a full scan).
	 *
	 * Selection priority:
	 *   1. A non-composite index on the matching path (`Primary` / `Unique` / `Index` / `MultiEntry`)
	 *   2. A composite (any type) where this column is the **leftmost** member,
	 *      i.e. `idx.columns[0]?.column.id === this.id`
	 *      (`CompositePrimary` / `CompositeUnique` / `CompositeIndex`).
	 *      The first qualifying composite wins.
	 *
	 * @param path Optional path for object-based data like `File`
	 *
	 * @internal
	 */
	"~getQueryableIdx"(path?: string): ColumnIndexType | undefined {
		// `~getIdxTypes()` implicity sorts composites last
		for (const entry of this["~getIdxTypes"](path)) {
			switch (entry.type) {
				case ColumnIndexTypeEnum.Index:
				case ColumnIndexTypeEnum.Primary:
				case ColumnIndexTypeEnum.Unique:
				case ColumnIndexTypeEnum.MultiEntry:
					return entry;
				case ColumnIndexTypeEnum.CompositePrimary:
				case ColumnIndexTypeEnum.CompositeUnique:
				case ColumnIndexTypeEnum.CompositeIndex: {
					const leftmost = entry.idxs.find(
						(idx) => idx.columns[0]?.column.id === this.id,
					);
					if (leftmost) return { idxs: [leftmost], type: entry.type };
					break;
				}
				default:
					throw DrizzlidbError.fromNever(entry);
			}
		}
	}

	/** @internal */
	"~hasIdxType"(idxType: NonCompositeColumnIndexTypeEnum): boolean {
		return !!this["~cfg"].idxs?.some((idx) => idx.type === idxType);
	}
}
