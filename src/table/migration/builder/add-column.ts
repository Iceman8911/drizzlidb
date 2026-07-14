import type { Join, UnionToTuple } from "type-fest";
import type { ColumnBuilder } from "@/column/base";
import { SerialColumnBuilder } from "@/column/serial";
import type { ColumnState } from "@/column/shared/types/column-shape";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import { createInvalidSchemaError } from "@/shared/error";
import type {
	InferTableColumnRecordType,
	TableColumnRecord,
} from "@/table/shared/column";

interface MigrationAddColumnState {
	builder: ColumnBuilder;
	name: string;
	sourceColumns: TableColumnRecord;
}

type GetOptionalInputType<TState extends ColumnState> =
	TState["insertMode"] extends "optional"
		? undefined | TState["inputType"]
		: TState["inputType"];

type GetNullishInputType<TState extends ColumnState> =
	TState["isNullable"] extends true
		? null | GetOptionalInputType<TState>
		: GetOptionalInputType<TState>;

type IsInputOptional<TState extends ColumnState> =
	TState["insertMode"] extends "optional" ? true : false;

type IsInputBanned<TState extends ColumnState> =
	TState["insertMode"] extends "absent" ? true : false;

type BackfillCallback<
	TState extends MigrationAddColumnState = MigrationAddColumnState,
> = (
	sourceRow: InferTableColumnRecordType<TState["sourceColumns"], "select">,
) => GetNullishInputType<TState["builder"]["~state"]>;

type BackfillValue<
	TState extends MigrationAddColumnState = MigrationAddColumnState,
> = GetNullishInputType<TState["builder"]["~state"]>;

type BackfillInput<
	TState extends MigrationAddColumnState = MigrationAddColumnState,
> = BackfillCallback<TState> | BackfillValue<TState>;

interface MigrationAddColumnBuilderResult<
	TState extends MigrationAddColumnState = MigrationAddColumnState,
> {
	/** The callback or value that will be used to backfill the initialization value of the column */
	backfiller:
		| { cb: BackfillCallback<TState>; type: "cb" }
		| {
				type: "val";
				/** If `undefined`, the given builder MUST have a way of supplying a default value. */
				val: BackfillValue<TState>;
		  };

	/** The resultant builder */
	builder: TState["builder"];

	/** The column name */
	name: TState["name"];
}

class MigrationAddColumnBuilder<TState extends MigrationAddColumnState> {
	#builder: ColumnBuilder;
	#name: string;

	constructor(name: string, builder: ColumnBuilder) {
		this.#builder = builder;
		this.#name = name;
	}

	backfill(
		...args: IsInputBanned<TState["builder"]["~state"]> extends true
			? []
			: IsInputOptional<TState["builder"]["~state"]> extends true
				? [cbOrVal?: BackfillInput<TState>]
				: [cbOrVal: BackfillInput<TState>]
	): MigrationAddColumnBuilderResult<TState> {
		const cbOrVal = args[0];
		return {
			backfiller:
				typeof cbOrVal === "function"
					? { cb: cbOrVal as BackfillCallback, type: "cb" }
					: { type: "val", val: cbOrVal as BackfillValue },
			builder: this.#builder,
			name: this.#name,
		};
	}
}

type IsAddingDuplicateColumn<
	TName extends string,
	TColumnRecord extends TableColumnRecord,
> = TName extends keyof TColumnRecord
	? // Don't flag generic objects since they're escape hatches
		string extends keyof TColumnRecord
		? false
		: true
	: false;

type CreateDuplicateErrorMessage<
	TName extends string,
	TColumnRecord extends TableColumnRecord,
> = CreateDrizzlidbErrorMessage<`Duplicate column '${TName}'. Existing columns: '${Join<UnionToTuple<keyof TColumnRecord> extends string[] ? UnionToTuple<keyof TColumnRecord> : [], ", ">}'.`>;

type IsAddingSerialColumn<TBuilder extends ColumnBuilder> =
	TBuilder extends SerialColumnBuilder ? true : false;

type CreateUnsupportedSerialColumnErrorMessage<TName extends string> =
	CreateDrizzlidbErrorMessage<
		ReturnType<typeof createUnsupportedSerialColumnErrorMessageString<TName>>
	>;

const createUnsupportedSerialColumnErrorMessageString = <TName extends string>(
	name: TName,
) =>
	`Serial column '${name}' is unsupported. Serial columns are meant to be primary keys, however primary key constraints cannot be altered during migrations. Prefer calling '.recreate()' on the table instance.` as const;

type AddColumnFactory<TSourceColumns extends TableColumnRecord> = <
	TName extends string,
	TBuilder extends ColumnBuilder,
>(
	this: IsAddingDuplicateColumn<TName, TSourceColumns> extends true
		? CreateDuplicateErrorMessage<TName, TSourceColumns>
		: IsAddingSerialColumn<TBuilder> extends true
			? CreateUnsupportedSerialColumnErrorMessage<TName>
			: void,
	name: TName,
	builder: TBuilder,
) => MigrationAddColumnBuilder<{
	builder: TBuilder;
	name: TName;
	sourceColumns: TSourceColumns;
}>;

// Extracted to prevent useless re-allocations
// biome-ignore lint/suspicious/noExplicitAny: <i don't think there's a better way :p>
const _createMigrationAddColumnBuilder: AddColumnFactory<any> = (
	name,
	builder,
) => {
	if (builder instanceof SerialColumnBuilder)
		throw createInvalidSchemaError(
			createUnsupportedSerialColumnErrorMessageString(name),
		);

	return new MigrationAddColumnBuilder(name, builder);
};

const createMigrationAddColumnBuilder = <
	TSourceColumns extends TableColumnRecord,
>(): AddColumnFactory<TSourceColumns> => _createMigrationAddColumnBuilder;

export {
	createMigrationAddColumnBuilder,
	type MigrationAddColumnBuilderResult as MigrationAddColumnResult,
};
