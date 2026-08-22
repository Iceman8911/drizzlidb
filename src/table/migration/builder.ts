import type { Column, ColumnBuilder } from "@/column/base";
import { type SerialColumn, SerialColumnBuilder } from "@/column/serial";
import type {
	InferBuiltColumnType,
	InferColumnTypeAsObject,
	InferColumnTypeAsValue,
} from "@/column/shared/types/column-helpers";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import { createInvalidSchemaError } from "@/shared/error";
import type { AtLeastOne, JoinUnion, Patch } from "@/shared/types/util";
import type {
	IdxBuilderCallback,
	IdxName,
	SecondaryKeyRecord,
} from "@/table/index-builder";
import type {
	InferTableColumnRecordType,
	TableColumnRecord,
} from "@/table/shared/types/column";
import type { Table } from "@/table/table";

// General utils

type DoesColumnBlockInput<TBuilder extends Column | ColumnBuilder> =
	"absent" extends TBuilder["~state"]["insertMode"] ? true : false;

type DoesColumnHaveDefault<TBuilder extends Column | ColumnBuilder> =
	"optional" extends TBuilder["~state"]["insertMode"] ? true : false;

type AtLeastOneColumnName<TColumnRecord extends TableColumnRecord> = AtLeastOne<
	keyof TColumnRecord & string
>;

type AtLeastOneIdxName = AtLeastOne<IdxName>;

type IsColumnNameInUse<
	TName extends string,
	TColumnRecord extends TableColumnRecord,
> = TName extends keyof TColumnRecord
	? // Don't flag generic objects since they're escape hatches
		string extends keyof TColumnRecord
		? false
		: true
	: false;

type IsSerialColumn<TColumn extends Column> = TColumn extends SerialColumn
	? true
	: false;

type CreateUnsupportedSerialColumnErrorMessage<TName extends string> =
	CreateDrizzlidbErrorMessage<
		ReturnType<typeof createUnsupportedSerialColumnErrorMessageString<TName>>
	>;

const createUnsupportedSerialColumnErrorMessageString = <TName extends string>(
	name: TName,
) =>
	`Serial column '${name}' is unsupported. Serial columns are meant to be primary keys, however primary key constraints cannot be altered during migrations. Prefer calling '.recreate()' on the table instance.` as const;

// Add column

type AddColumnToColumnRecord<
	TName extends string,
	TColumn extends Column,
	TRecordToAppendTo extends TableColumnRecord,
> = TRecordToAppendTo & { [K in TName]: TColumn };

type AddColumnBackfillCallback<
	TColumn extends Column = Column,
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = (
	sourceRow: InferTableColumnRecordType<TColumnRecord, "select">,
) => InferColumnTypeAsValue<TColumn, "insert">;

type AddColumnBackfillValue<TColumn extends Column = Column> =
	InferColumnTypeAsValue<TColumn, "insert">;

type AddColumnBackfillInput<
	TColumn extends Column = Column,
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> =
	| AddColumnBackfillCallback<TColumn, TColumnRecord>
	| AddColumnBackfillValue<TColumn>;

type CreateDuplicateColumnErrorMessage<
	TColumnName extends string,
	TColumnRecord extends TableColumnRecord,
> = CreateDrizzlidbErrorMessage<`Duplicate column '${TColumnName}'. Existing columns: '${JoinUnion<keyof TColumnRecord>}'.`>;

// Alter column

type AlterExistingColumnInColumnRecord<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord,
	TNewColumn extends Column,
> = Patch<TColumnRecord, { [K in TColumnName]: TNewColumn }>;

type DoesAlteredColumnRequireDataTransformation<
	TOriginalColumn extends Column,
	TAlteredColumn extends Column,
> = // e.g { foo: number } extends { foo: number | null }, A column can become nullable / optional / etc without requiring a data transformation, but not vice versa
	InferColumnTypeAsObject<
		TOriginalColumn,
		"select"
	> extends InferColumnTypeAsObject<TAlteredColumn, "select">
		? false
		: true;

// Drop column

type CanColumnsBeDropped<
	TColumnRecord extends TableColumnRecord,
	TColumnNames extends AtLeastOneColumnName<TColumnRecord>,
> = TColumnNames[number] extends keyof TColumnRecord ? true : false;

type DropColumnsFromColumnRecord<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
	TColumnNames extends
		AtLeastOneColumnName<TColumnRecord> = AtLeastOneColumnName<TColumnRecord>,
> = Omit<TColumnRecord, TColumnNames[number]>;

type CreateUnableToDropNonExistentColumnErrorMessage<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
	TColumnNames extends
		AtLeastOneColumnName<TColumnRecord> = AtLeastOneColumnName<TColumnRecord>,
> = CreateDrizzlidbErrorMessage<`Cannot drop a column named '${JoinUnion<TColumnNames[number], " OR ">}'. At least one is missing in the existing columns '${JoinUnion<keyof TColumnRecord>}'`>;

// Rename column

type RenameColumnInColumnRecord<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord,
	TNewName extends string,
> = Omit<TColumnRecord, TColumnName> & {
	[K in TNewName]: Patch<
		TColumnRecord[TColumnName],
		{ readonly name: TNewName }
	>;
};

type CreateUnableToRenameColumnErrorMessage<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord,
	TConflictingName extends string,
> = CreateDrizzlidbErrorMessage<`Cannot rename column '${TColumnName & string}' to '${TConflictingName}' because a it conflicts with a pre-existing column in '${JoinUnion<keyof TColumnRecord>}'`>;

// Operation interfaces
// DO NOT CHANGE THE TYPES. New operations are okayish, but these do not change other than for breaking versions

export interface MigrationAddColumnOperation {
	op: {
		column: Column;

		/** The callback or value that will be used to backfill the initialization value of the column */
		backfiller:
			| { cb: AddColumnBackfillCallback; type: "cb" }
			| {
					type: "val";
					/** If `undefined`, the given builder MUST have a way of supplying a default value. */
					val: AddColumnBackfillValue;
			  };
	};
	type: "addColumn";
}

export interface MigrationDropColumnOperation {
	op: Set<string>;
	type: "dropColumn";
}

export interface MigrationAddIndexOperation {
	op: IdxBuilderCallback;
	type: "addIndex";
}

export interface MigrationDropIndexOperation {
	op: Set<IdxName>;
	type: "dropIndex";
}

export interface MigrationAlterColumnOperation {
	op: {
		column: Column;

		/** For optionally porting the data present in the column. The returned data is processed by the given column shape */
		transform?: (column: unknown) => unknown;
	};
	type: "alterColumn";
}

export interface MigrationRenameColumnOperation {
	op: { oldName: string; newName: string };
	type: "renameColumn";
}

export type MigrationOperation =
	| MigrationAddColumnOperation
	| MigrationDropColumnOperation
	| MigrationAddIndexOperation
	| MigrationDropIndexOperation
	| MigrationAlterColumnOperation
	| MigrationRenameColumnOperation;

export type Migration = ReadonlyArray<MigrationOperation>;

export class MigrationBuilder<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
	TSecondaryKeyRecord extends SecondaryKeyRecord = SecondaryKeyRecord,
> {
	private operations_: MigrationOperation[] = [];
	private pkColumnNames_: ReadonlySet<string>;
	private table_: Table;

	constructor(table: Table, pkColumnNames: ReadonlySet<string> = new Set()) {
		this.pkColumnNames_ = pkColumnNames;
		this.table_ = table;
	}

	addColumn<
		TColumnName extends string,
		TColumnBuilder extends ColumnBuilder,
		// Cached alias to reduce repetition
		TColumnToAdd extends Column = InferBuiltColumnType<
			TColumnBuilder,
			TColumnName
		>,
	>(
		this: IsColumnNameInUse<TColumnName, TColumnRecord> extends true
			? CreateDuplicateColumnErrorMessage<TColumnName, TColumnRecord>
			: IsSerialColumn<TColumnToAdd> extends true
				? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
				: this,
		...args: DoesColumnBlockInput<TColumnBuilder> extends true
			? [column: TColumnName, newBuilder: TColumnBuilder]
			: DoesColumnHaveDefault<TColumnBuilder> extends true
				? [
						column: TColumnName,
						newBuilder: TColumnBuilder,
						backfiller?: AddColumnBackfillInput<TColumnToAdd, TColumnRecord>,
					]
				: [
						column: TColumnName,
						newBuilder: TColumnBuilder,
						backfiller: AddColumnBackfillInput<TColumnToAdd, TColumnRecord>,
					]
	): MigrationBuilder<
		AddColumnToColumnRecord<TColumnName, TColumnToAdd, TColumnRecord>
	>;

	addColumn(
		columnName: string,
		builder: ColumnBuilder,
		backfiller?: AddColumnBackfillInput,
	) {
		if (builder instanceof SerialColumnBuilder)
			throw createInvalidSchemaError(
				createUnsupportedSerialColumnErrorMessageString(columnName),
			);

		const column = builder["~build"](this.table_, columnName);

		this.operations_.push({
			op: {
				backfiller:
					typeof backfiller === "function"
						? { cb: backfiller as AddColumnBackfillCallback, type: "cb" }
						: { type: "val", val: backfiller as AddColumnBackfillValue },
				column,
			},
			type: "addColumn",
		});

		return this;
	}

	alterColumn<
		TColumnName extends keyof TColumnRecord & string,
		TNewBuilderToUse extends ColumnBuilder,
		// Cached aliases to reduce repetition
		TOriginalColumn extends Column = TColumnRecord[TColumnName],
		TNewColumnToUse extends Column = InferBuiltColumnType<
			TNewBuilderToUse,
			TColumnName
		>,
	>(
		this: IsSerialColumn<TOriginalColumn> extends true
			? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
			: this,
		...args: DoesColumnBlockInput<TNewColumnToUse> extends true
			? [column: TColumnName, newBuilder: TNewBuilderToUse]
			: DoesAlteredColumnRequireDataTransformation<
						TOriginalColumn,
						TNewColumnToUse
					> extends true
				? [
						column: TColumnName,
						newBuilder: TNewBuilderToUse,
						dataTransformer: (
							oldColumnData: InferColumnTypeAsValue<TOriginalColumn, "select">,
						) => InferColumnTypeAsValue<TNewColumnToUse, "insert">,
					]
				: [
						column: TColumnName,
						newBuilder: TNewBuilderToUse,
						dataTransformer?: (
							oldColumnData: InferColumnTypeAsValue<TOriginalColumn, "select">,
						) => InferColumnTypeAsValue<TNewColumnToUse, "insert">,
					]
	): MigrationBuilder<
		AlterExistingColumnInColumnRecord<
			TColumnRecord,
			TColumnName,
			TNewColumnToUse
		>
	>;

	alterColumn(
		columnName: string,
		newBuilder: ColumnBuilder,
		dataTransformer?: (oldColumnData: never) => unknown,
	) {
		if (newBuilder instanceof SerialColumnBuilder)
			throw createInvalidSchemaError(
				createUnsupportedSerialColumnErrorMessageString(columnName),
			);

		const column = newBuilder["~build"](this.table_, columnName);

		this.operations_.push({
			op: {
				column,
				transform: dataTransformer as never,
			},
			type: "alterColumn",
		});

		return this as never;
	}

	addIndex(cb: IdxBuilderCallback<TColumnRecord>): this {
		this.operations_.push({
			op: cb as IdxBuilderCallback,
			type: "addIndex",
		});

		return this;
	}

	/** Indexes of columns to be dropped with automatically be deleted. */
	dropColumn<TColumnNames extends AtLeastOneColumnName<TColumnRecord>>(
		this: CanColumnsBeDropped<TColumnRecord, TColumnNames> extends true
			? true extends IsSerialColumn<TColumnRecord[TColumnNames[number]]>
				? CreateUnsupportedSerialColumnErrorMessage<
						JoinUnion<TColumnNames[number]>
					>
				: this
			: CreateUnableToDropNonExistentColumnErrorMessage<
					TColumnRecord,
					TColumnNames
				>,
		...columnNames: TColumnNames
	): MigrationBuilder<DropColumnsFromColumnRecord<TColumnRecord, TColumnNames>>;
	dropColumn(...columnNames: AtLeastOne<string>) {
		for (const name of columnNames) {
			if (this.pkColumnNames_.has(name))
				throw createInvalidSchemaError(
					`Column '${name}' is part of a primary key constraint and cannot be dropped in migrations. See '.recreate()' instead.`,
				);
		}

		this.operations_.push({
			op: new Set(columnNames),
			type: "dropColumn",
		});

		return this as never;
	}

	dropIndex(...names: AtLeastOneIdxName): this {
		this.operations_.push({ op: new Set(names), type: "dropIndex" });

		return this;
	}

	renameColumn<
		TColumnName extends keyof TColumnRecord & string,
		TNewName extends string,
	>(
		this: IsColumnNameInUse<TNewName, TColumnRecord> extends false
			? IsSerialColumn<TColumnRecord[TColumnName]> extends true
				? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
				: this
			: CreateUnableToRenameColumnErrorMessage<
					TColumnRecord,
					TColumnName,
					TNewName
				>,
		columnName: TColumnName,
		newName: TNewName,
	): MigrationBuilder<
		RenameColumnInColumnRecord<TColumnRecord, TColumnName, TNewName>
	>;
	renameColumn(columnName: string, newName: string) {
		if (this.pkColumnNames_.has(columnName))
			throw createInvalidSchemaError(
				createUnsupportedSerialColumnErrorMessageString(columnName),
			);

		this.operations_.push({
			op: { newName, oldName: columnName },
			type: "renameColumn",
		});

		return this as never;
	}

	"~build"(): ReadonlyArray<MigrationOperation> {
		return this.operations_;
	}
}
