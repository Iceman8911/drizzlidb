/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { BaseColumn } from "../column/base";
import { ColumnHelper } from "../column/shared/column-helpers";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { TableColumnRecord } from "./shared/column";

type CompositeIdxType = "index" | "primary" | "unique";

export type TableCompositeIdxObject<
	TColumns extends BaseColumn[] = BaseColumn[],
> = {
	type: CompositeIdxType;
	columns: TColumns;
	name: string;
};

type AtLeastTwo<T = BaseColumn> = [T, T, ...T[]];

type ExtractColumnState<T> =
	T extends BaseColumn<infer _RName, infer RState> ? RState : never;

type DoColumnsAlreadyHavePrimaryKey<TColumns extends TableColumnRecord> =
	true extends ExtractColumnState<
		TColumns[keyof TColumns]
	>["indexMeta"]["isPrimaryKey"]
		? true
		: false;

type IsColumnNullable<TColumn> =
	ExtractColumnState<TColumn>["selectSurface"]["nullable"];

type AnyColumnNullable<TColumns extends BaseColumn[]> =
	true extends IsColumnNullable<TColumns[number]> ? true : false;

interface ErrorMessage {
	primaryAndNullableIncompatibility: "🚨 Composite primary key Idx constraints cannot be enforced on nullable columns for simplicity. Choose between primary keys or nullability.";
	primaryKeyAlreadyExists: "🚨 A primary key constraint has already been set on the columns.";
	uniqueAndNullableIncompatibility: "🚨 Composite unique Idx constraints cannot be enforced on nullable columns for simplicity. Choose between uniqueness or nullability.";
}

type CompositeIdxCreateMethod<TAllowed extends BaseColumn = BaseColumn> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns
	): TableCompositeIdxObject<TColumns>;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns]
	): TableCompositeIdxObject<TColumns>;
};

type ResolveUniqueIdxErrorAndValue<
	TColumns extends AtLeastTwo<BaseColumn>,
	TMode extends "result" | "arg",
> =
	true extends AnyColumnNullable<TColumns>
		? { ERROR: ErrorMessage["uniqueAndNullableIncompatibility"] }
		: "arg" extends TMode
			? {}
			: TableCompositeIdxObject<TColumns>;

type CompositeIdxUniqueMethod<TAllowed extends BaseColumn = BaseColumn> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns & ResolveUniqueIdxErrorAndValue<TColumns, "arg">
	): ResolveUniqueIdxErrorAndValue<TColumns, "result">;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns] &
			ResolveUniqueIdxErrorAndValue<TColumns, "arg">
	): ResolveUniqueIdxErrorAndValue<TColumns, "result">;
};

type ResolvePrimaryIdxErrorAndValue<
	TColumns extends AtLeastTwo<BaseColumn>,
	TColumnRecord extends TableColumnRecord,
	TMode extends "result" | "arg",
> =
	true extends AnyColumnNullable<TColumns>
		? { ERROR: ErrorMessage["primaryAndNullableIncompatibility"] }
		: true extends DoColumnsAlreadyHavePrimaryKey<TColumnRecord>
			? { ERROR: ErrorMessage["primaryKeyAlreadyExists"] }
			: "arg" extends TMode
				? {}
				: TableCompositeIdxObject<TColumns>;

type CompositeIdxPrimaryMethod<
	TAllowed extends BaseColumn = BaseColumn,
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = {
	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: TColumns &
			ResolvePrimaryIdxErrorAndValue<TColumns, TColumnRecord, "arg">
	): ResolvePrimaryIdxErrorAndValue<TColumns, TColumnRecord, "result">;

	<TColumns extends AtLeastTwo<TAllowed>>(
		...args: readonly [string, ...TColumns] &
			ResolvePrimaryIdxErrorAndValue<TColumns, TColumnRecord, "arg">
	): ResolvePrimaryIdxErrorAndValue<TColumns, TColumnRecord, "result">;
};

interface CompositeIdxMethodRecord<TColumns extends TableColumnRecord> {
	/** Creates a regular composite / compound Idx between 2 or more columns. */
	index: CompositeIdxCreateMethod<TColumns[keyof TColumns]>;

	/** Creates a unique primary key-based composite / compound Idx between 2 or more columns.
	 *
	 * Won't work if a primary key already exists.
	 *
	 * NOTE: The uniqueness is calculated based off the individual columns, not the Idx tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
	 */
	primary: CompositeIdxPrimaryMethod<TColumns[keyof TColumns], TColumns>;

	/** Creates a unique composite / compound Idx between 2 or more columns.
	 *
	 * NOTE: The uniqueness is calculated based off the individual columns, not the Idx tuple e.g `[0, 1]` and `[1, 2]` are not allowed.
	 */
	unique: CompositeIdxUniqueMethod<TColumns[keyof TColumns]>;
}

export type TableCompositeIdxCallback<TColumns extends TableColumnRecord> = (
	columns: TColumns,
	compositeIdxMethod: CompositeIdxMethodRecord<TColumns>,
) => ReadonlyArray<TableCompositeIdxObject>;

const isString = (val: unknown): val is string => typeof val === "string";

const getCompositeIdx = ({
	args,
	cb,
	type,
	suffix,
}: {
	args: [string, ...AtLeastTwo] | AtLeastTwo;
	type: CompositeIdxType;
	cb?(column: BaseColumn): void;
	suffix: string;
}) => {
	const res: TableCompositeIdxObject = { columns: [], name: "", type };

	let shouldMakeCustomName = false;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];

		if (!i) {
			// First element is a custom index name
			if (isString(arg)) res.name = arg;
			else shouldMakeCustomName = true;
		}

		if (!isString(arg)) {
			const _arg = arg as BaseColumn;

			cb?.(_arg);

			res.columns.push(_arg);

			if (shouldMakeCustomName) res.name += `${_arg.name}_`;
		}
	}

	if (shouldMakeCustomName) res.name += `${suffix}_idx`;

	return res as never;
};

const getCompositeRegularIdx: CompositeIdxCreateMethod = (...args) => {
	return getCompositeIdx({ args: args as never, suffix: "", type: "index" });
};

const getCompositePrimaryIdx: CompositeIdxPrimaryMethod = (...args) => {
	return getCompositeIdx({
		args: args as never,
		cb(col) {
			const { name } = col;
			const { isPrimaryKey, isNullable } = col[ColumnHelper.Config];
			const type = col[ColumnHelper.Type];

			if (isPrimaryKey)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.SchemaInvalid,
					details: { name, type },
					message:
						"Pre-existing primary key conflicts with composite key creation.",
				});

			if (isNullable)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.SchemaInvalid,
					details: { name, type },
					message: "Composite primary key-pairs cannot be nullable.",
				});
		},
		suffix: "primary",
		type: "primary",
	});
};

const getCompositeUniqueIdx: CompositeIdxUniqueMethod = (...args) => {
	return getCompositeIdx({
		args: args as never,
		cb(col) {
			if (col[ColumnHelper.Config].isNullable)
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.SchemaInvalid,
					details: { name: col.name, type: col[ColumnHelper.Type] },
					message: "Composite unique key-pairs cannot be nullable.",
				});
		},
		suffix: "unique",
		type: "unique",
	});
};

export const tableCompositeIdxMethodRecord = {
	index: getCompositeRegularIdx,
	primary: getCompositePrimaryIdx,
	unique: getCompositeUniqueIdx,
} as const satisfies CompositeIdxMethodRecord<TableColumnRecord>;
