import type { ValueOf } from "type-fest";
import {
	type Column,
	type ColumnBuilder,
	getColumnFromColumnLike,
} from "@/column/base";
import { type SerialColumn, SerialColumnBuilder } from "@/column/serial";
import type {
	ColumnLike,
	GetColumnFromColumnLike,
} from "@/column/shared/column-like";
import type {
	ColumnWithKeyPath,
	KeyPathableColumn,
} from "@/column/shared/keypath";
import type {
	InferBuiltColumnType,
	InferColumnTypeAsObject,
	InferColumnTypeAsValue,
	ResetColumnGenerics,
} from "@/column/shared/types/column-helpers";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import { createInvalidSchemaError } from "@/shared/error";
import type {
	AtLeastOne,
	HasOverlap,
	JoinUnion,
	Patch,
	Satisfies,
} from "@/shared/types/util";
import type {
	AnyIdxBuilderResult,
	ExtractStringFromIdxName,
	GetBuiltIdxType,
	IdxBuilder,
	IdxBuilderCallback,
	IdxName,
	PrimaryKeyBuilderResult,
	SecondaryKeyBuilderResult,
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

type AtLeastOneString = AtLeastOne<string>;
// `string` is preferred over `IdxName` cus of user autocomplete
type AtLeastOneIndexNameString<
	TIndexRecord extends SecondaryKeyRecord = SecondaryKeyRecord,
> = AtLeastOne<keyof TIndexRecord & string>;
type AtLeastOneIndexBuilder = AtLeastOne<IdxBuilder>;
type AtLeastOneKey = AtLeastOne<AnyIdxBuilderResult>;
type AtLeastOneColumnLike = AtLeastOne<ColumnLike>;

type PrimaryKeyBuilderResultArray = ReadonlyArray<PrimaryKeyBuilderResult>;
type SecondaryKeyBuilderResultArray = ReadonlyArray<SecondaryKeyBuilderResult>;
type AnyIdxBuilderResultArray = ReadonlyArray<AnyIdxBuilderResult>;

type ExtractAllPrimaryKeysFromBuiltIdxs<
	TBuiltIndexes extends AnyIdxBuilderResultArray,
> = TBuiltIndexes extends readonly [
	infer RFirstBuiltIdx extends AnyIdxBuilderResult,
	...infer ROtherBuiltIdxs extends AnyIdxBuilderResultArray,
]
	? [RFirstBuiltIdx] extends [PrimaryKeyBuilderResult]
		? readonly [
				RFirstBuiltIdx,
				...ExtractAllPrimaryKeysFromBuiltIdxs<ROtherBuiltIdxs>,
			]
		: ExtractAllPrimaryKeysFromBuiltIdxs<ROtherBuiltIdxs>
	: readonly [];

type ExtractAllSecondaryKeysFromBuiltIdxs<
	TBuiltIndexes extends AnyIdxBuilderResultArray,
> = TBuiltIndexes extends readonly [
	infer RFirstBuiltIdx extends AnyIdxBuilderResult,
	...infer ROtherBuiltIdxs extends AnyIdxBuilderResultArray,
]
	? [RFirstBuiltIdx] extends [SecondaryKeyBuilderResult]
		? readonly [
				RFirstBuiltIdx,
				...ExtractAllSecondaryKeysFromBuiltIdxs<ROtherBuiltIdxs>,
			]
		: ExtractAllSecondaryKeysFromBuiltIdxs<ROtherBuiltIdxs>
	: readonly [];

type IsColumnNamePartOfPrimaryKey<
	TPrimaryKey extends PrimaryKeyBuilderResult,
	TColumnName extends string,
	// Cached helpers
	TPrimaryKeyColumnLikes extends
		AtLeastOneColumnLike = TPrimaryKey["columnLikes"],
	TPrimaryKeyColumnNames extends ReadonlyArray<string> = {
		[K in keyof TPrimaryKeyColumnLikes]: GetColumnFromColumnLike<
			TPrimaryKeyColumnLikes[K]
		>["name"];
	},
> = HasOverlap<TPrimaryKeyColumnNames[number], TColumnName>;

type CannotModifyColumnThatIsPartOfPrimaryKeyErrorMessage<
	TColumnName extends string,
> =
	CreateDrizzlidbErrorMessage<`Column '${TColumnName}' cannot be modified or altered in any way since it is part of the primary key.`>;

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

// Add index

type CannotAddNewPrimaryKeyErrorMessage =
	CreateDrizzlidbErrorMessage<`Primary keys cannot be added during migrations. Use '.recreate()' instead.`>;

type ExtractConflictingIndexesFromSecondaryKeys<
	TIndexRecord extends SecondaryKeyRecord,
	TBuiltIndexes extends SecondaryKeyBuilderResultArray,
> = TBuiltIndexes extends readonly [
	infer RFirstBuiltIdx extends SecondaryKeyBuilderResult,
	...infer ROtherBuiltIdxs extends SecondaryKeyBuilderResultArray,
]
	? HasOverlap<
			ExtractStringFromIdxName<RFirstBuiltIdx["name"]>,
			keyof TIndexRecord
		> extends true
		? readonly [
				RFirstBuiltIdx,
				...ExtractConflictingIndexesFromSecondaryKeys<
					TIndexRecord,
					ROtherBuiltIdxs
				>,
			]
		: ExtractConflictingIndexesFromSecondaryKeys<TIndexRecord, ROtherBuiltIdxs>
	: readonly [];

type CannotOverwriteExistingIndexErrorMessage<TIndexName extends string> =
	CreateDrizzlidbErrorMessage<`Index(es) '${JoinUnion<TIndexName>}' cannot be overwritten. Drop them first via '.dropIndex(...indexNames).'`>;

type AddIndexesToIndexRecord<
	TRecord extends SecondaryKeyRecord,
	TSecondaryKeys extends SecondaryKeyBuilderResultArray,
> = TRecord & {
	[KBuiltIdx in TSecondaryKeys[number] as KBuiltIdx extends SecondaryKeyBuilderResult
		? ExtractStringFromIdxName<KBuiltIdx["name"]>
		: never]: KBuiltIdx;
};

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

/** Should reflect the runtime behaviour in the migration executor */
type ShouldPreserveIndexAfterColumnAlteration<
	TOldColumn extends Column,
	TNewColumn extends Column,
	// Cached aliases
	TAreColumnsOfSameType extends boolean = HasOverlap<
		ResetColumnGenerics<TOldColumn>,
		ResetColumnGenerics<TNewColumn>
	>,
	TIsNewColumnIndexable extends boolean = TNewColumn["~state"]["isIndexable"],
> = TAreColumnsOfSameType extends true ? TIsNewColumnIndexable : false;

type AlterColumnLikesInIndexIfNeeded<
	TIndex extends SecondaryKeyBuilderResult,
	TNewColumn extends Column,
	// Cached aliases
	TColumnLikes extends AtLeastOneColumnLike = TIndex["columnLikes"],
	TColumnName extends string = TNewColumn["name"],
	TShouldAlterColumnLikes extends boolean = HasOverlap<
		GetColumnFromColumnLike<TColumnLikes[number]>["name"],
		TColumnName
	>,
> = TShouldAlterColumnLikes extends true
	? Patch<
			TIndex,
			Satisfies<
				{
					columnLikes: {
						[K in keyof TColumnLikes]: TColumnLikes[K] extends Column
							? TNewColumn
							: TColumnLikes[K] extends ColumnWithKeyPath
								? ColumnWithKeyPath<
										TNewColumn & KeyPathableColumn,
										TColumnLikes[K]["keyPath"]
									>
								: never;
					};
				},
				Partial<SecondaryKeyBuilderResult>
			>
		>
	: TIndex;

type AlterColumnLikesInIndexRecord<
	TIndexRecord extends SecondaryKeyRecord,
	TNewColumn extends Column,
	// Cached aliases
	TAlteredRecord = {
		[KIdxName in keyof TIndexRecord]: AlterColumnLikesInIndexIfNeeded<
			TIndexRecord[KIdxName],
			TNewColumn
		>;
	},
> = TAlteredRecord extends SecondaryKeyRecord ? TAlteredRecord : never;

// Drop column

type CanColumnsBeDropped<
	TColumnRecord extends TableColumnRecord,
	TColumnNames extends AtLeastOneColumnName<TColumnRecord>,
> = TColumnNames[number] extends keyof TColumnRecord ? true : false;

type DropColumnsFromColumnRecord<
	TColumnRecord extends TableColumnRecord,
	TColumnNames extends AtLeastOneColumnName<TColumnRecord>,
> = Omit<TColumnRecord, TColumnNames[number]>;

type CreateUnableToDropNonExistentColumnErrorMessage<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
	TColumnNames extends
		AtLeastOneColumnName<TColumnRecord> = AtLeastOneColumnName<TColumnRecord>,
> = CreateDrizzlidbErrorMessage<`Cannot drop a column named '${JoinUnion<TColumnNames[number], " OR ">}'. At least one is missing in the existing columns '${JoinUnion<keyof TColumnRecord>}'`>;

type FindIndexNameUnionToDropFromColumnRecord<
	TIndexRecord extends SecondaryKeyRecord,
	TColumnRecord extends TableColumnRecord,
	TColumnNamesToDrop extends AtLeastOneString,
	// Cached helpers
	TAnyColumnToDrop extends Column = TColumnRecord[TColumnNamesToDrop[number]],
	TRecordOfIndexesToDrop extends SecondaryKeyRecord = {
		[KIndex in ValueOf<TIndexRecord> as HasOverlap<
			// If this is true, then the current index needs to be dropped
			GetColumnFromColumnLike<KIndex["columnLikes"][number]>,
			TAnyColumnToDrop
		> extends true
			? ExtractStringFromIdxName<KIndex["name"]>
			: never]: KIndex;
	},
	TIndexNamesToDrop = keyof TRecordOfIndexesToDrop,
> = TIndexNamesToDrop & string;

// Drop index

type DropIndexNameUnionFromIndexRecord<
	TRecord extends SecondaryKeyRecord,
	TIndexNameUnion extends string,
> = Omit<TRecord, TIndexNameUnion>;

type DropIndexesRelatedToColumns<
	TIndexRecord extends SecondaryKeyRecord,
	TColumnRecord extends TableColumnRecord,
	TColumnNames extends AtLeastOneString,
> = DropIndexNameUnionFromIndexRecord<
	TIndexRecord,
	FindIndexNameUnionToDropFromColumnRecord<
		TIndexRecord,
		TColumnRecord,
		TColumnNames
	>
>;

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

type RenameColumn<TColumn extends Column, TNewName extends string> = Patch<
	TColumn,
	Satisfies<{ name: TNewName }, Partial<Column>>
>;

type RenameColumnLike<
	TColumnLike extends ColumnLike,
	TNewName extends string,
> = TColumnLike extends ColumnWithKeyPath
	? ColumnWithKeyPath<
			RenameColumn<TColumnLike["column"], TNewName>,
			TColumnLike["keyPath"]
		>
	: TColumnLike extends Column
		? RenameColumn<TColumnLike, TNewName>
		: never;

type RenameColumnLikesInIndexRecordIfNecessary<
	TIndex extends SecondaryKeyBuilderResult,
	TOldColumnName extends string,
	TNewColumnName extends string,
	// Cached helpers
	TColumnLikes extends AtLeastOneColumnLike = TIndex["columnLikes"],
> = Patch<
	TIndex,
	Satisfies<
		{
			columnLikes: {
				[K in keyof TColumnLikes]: GetColumnFromColumnLike<
					TColumnLikes[K]
				>["name"] extends TOldColumnName
					? RenameColumnLike<TColumnLikes[K], TNewColumnName>
					: TColumnLikes[K];
			};
		},
		Partial<SecondaryKeyBuilderResult>
	>
>;

type RenameColumnLikesInIndexRecordForAffectedColumns<
	TIndexRecord extends SecondaryKeyRecord,
	TOldColumnName extends string,
	TNewColumnName extends string,
	// Cached helpers
	TRenamedRecord = {
		[KIndexName in keyof TIndexRecord]: RenameColumnLikesInIndexRecordIfNecessary<
			TIndexRecord[KIndexName],
			TOldColumnName,
			TNewColumnName
		>;
	},
> = TRenamedRecord extends SecondaryKeyRecord ? TRenamedRecord : never;

type CreateUnableToRenameColumnErrorMessage<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord,
	TConflictingName extends string,
> = CreateDrizzlidbErrorMessage<`Cannot rename column '${TColumnName & string}' to '${TConflictingName}' because a it conflicts with a pre-existing column in '${JoinUnion<keyof TColumnRecord>}'`>;

// Rename index

type DoesIndexNameExistInIndexRecord<
	TRecord extends SecondaryKeyRecord,
	TIndexName extends string,
> = HasOverlap<keyof TRecord, TIndexName>;

type RenameIndexInIndexRecord<
	TRecord extends SecondaryKeyRecord,
	TOldIndexName extends string,
	TNewIndexName extends string,
	// Cached aliases
	TIndexToRename extends SecondaryKeyBuilderResult = TRecord[TOldIndexName],
> = Omit<TRecord, TOldIndexName> & {
	[K in TNewIndexName]: Patch<
		TIndexToRename,
		Satisfies<
			{ name: IdxName<TNewIndexName> },
			Partial<SecondaryKeyBuilderResult>
		>
	>;
};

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

export interface MigrationRenameIndexOperation {
	op: { oldName: IdxName; newName: IdxName };
	type: "renameIndex";
}

export type MigrationOperation =
	| MigrationAddColumnOperation
	| MigrationDropColumnOperation
	| MigrationAddIndexOperation
	| MigrationDropIndexOperation
	| MigrationAlterColumnOperation
	| MigrationRenameColumnOperation
	| MigrationRenameIndexOperation;

export type Migration = ReadonlyArray<MigrationOperation>;

export class MigrationBuilder<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
	TPrimaryKey extends PrimaryKeyBuilderResult = PrimaryKeyBuilderResult,
	TSecondaryKeyRecord extends SecondaryKeyRecord = SecondaryKeyRecord,
> {
	private operations_: MigrationOperation[] = [];
	private pkColumnNames_: ReadonlySet<string>;
	private table_: Table;

	constructor(
		table: Table,
		pkColumnNames: ReadonlySet<string> = new Set(
			table.pk.columnLikes.map(
				(columnLike) => getColumnFromColumnLike(columnLike).name,
			),
		),
	) {
		this.pkColumnNames_ = pkColumnNames;
		this.table_ = table;
	}

	addColumn<
		const TColumnName extends string,
		const TColumnBuilder extends ColumnBuilder,
		// Cached alias to reduce repetition
		const TColumnToAdd extends Column = InferBuiltColumnType<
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
		AddColumnToColumnRecord<TColumnName, TColumnToAdd, TColumnRecord>,
		TPrimaryKey,
		TSecondaryKeyRecord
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
		const TColumnName extends keyof TColumnRecord & string,
		const TNewBuilderToUse extends ColumnBuilder,
		// Cached aliases to reduce repetition
		const TOriginalColumn extends Column = TColumnRecord[TColumnName],
		const TNewColumnToUse extends Column = InferBuiltColumnType<
			TNewBuilderToUse,
			TColumnName
		>,
	>(
		this: IsSerialColumn<TOriginalColumn> extends true
			? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
			: IsColumnNamePartOfPrimaryKey<TPrimaryKey, TColumnName> extends true
				? CannotModifyColumnThatIsPartOfPrimaryKeyErrorMessage<TColumnName>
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
		>,
		TPrimaryKey,
		ShouldPreserveIndexAfterColumnAlteration<
			TOriginalColumn,
			TNewColumnToUse
		> extends true
			? AlterColumnLikesInIndexRecord<TSecondaryKeyRecord, TNewColumnToUse>
			: DropIndexesRelatedToColumns<
					TSecondaryKeyRecord,
					TColumnRecord,
					[TColumnName]
				>
	>;

	alterColumn(
		columnName: string,
		newBuilder: ColumnBuilder,
		dataTransformer?: (oldColumnData: never) => unknown,
	) {
		if (this.pkColumnNames_.has(columnName))
			// TODO: add tests and type-level updates where possible
			throw createInvalidSchemaError(
				`Column '${columnName}' is part of a primary key and cannot be altered`,
			);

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

	addIndex<
		const TIndexBuilders extends AtLeastOneIndexBuilder,
		// Cached helpers
		const TBuiltIndexes extends AtLeastOneKey = {
			[K in keyof TIndexBuilders]: GetBuiltIdxType<TIndexBuilders[K]>;
		},
		const TBuiltPrimaryKeys extends
			PrimaryKeyBuilderResultArray = ExtractAllPrimaryKeysFromBuiltIdxs<TBuiltIndexes>,
		const TBuiltSecondaryKeys extends
			SecondaryKeyBuilderResultArray = ExtractAllSecondaryKeysFromBuiltIdxs<TBuiltIndexes>,
		const TConflictingIndexes extends
			SecondaryKeyBuilderResultArray = ExtractConflictingIndexesFromSecondaryKeys<
			TSecondaryKeyRecord,
			TBuiltSecondaryKeys
		>,
	>(
		this: TConflictingIndexes["length"] extends 0
			? TBuiltPrimaryKeys["length"] extends 0
				? this
				: CannotAddNewPrimaryKeyErrorMessage
			: CannotOverwriteExistingIndexErrorMessage<
					TConflictingIndexes[number]["name"]
				>,

		cb: IdxBuilderCallback<TColumnRecord, TIndexBuilders>,
	): MigrationBuilder<
		TColumnRecord,
		TPrimaryKey,
		AddIndexesToIndexRecord<TSecondaryKeyRecord, TBuiltSecondaryKeys>
	> {
		// Messing with 'this' in function definitions requires casts to manage
		const self = this as this;

		self.operations_.push({
			op: cb as never,
			type: "addIndex",
		});

		return self as never;
	}

	/** Indexes of columns to be dropped with automatically be deleted. */
	dropColumn<
		const TColumnNames extends AtLeastOneColumnName<TColumnRecord>,
		// Cached aliases
		const TAnyColumnName extends string = TColumnNames[number],
		const TJoinedColumnName extends string = JoinUnion<TAnyColumnName>,
	>(
		this: CanColumnsBeDropped<TColumnRecord, TColumnNames> extends true
			? true extends IsSerialColumn<TColumnRecord[TAnyColumnName]>
				? CreateUnsupportedSerialColumnErrorMessage<TJoinedColumnName>
				: IsColumnNamePartOfPrimaryKey<TPrimaryKey, TAnyColumnName> extends true
					? CannotModifyColumnThatIsPartOfPrimaryKeyErrorMessage<TJoinedColumnName>
					: this
			: CreateUnableToDropNonExistentColumnErrorMessage<
					TColumnRecord,
					TColumnNames
				>,
		...columnNames: TColumnNames
	): MigrationBuilder<
		DropColumnsFromColumnRecord<TColumnRecord, TColumnNames>,
		TPrimaryKey,
		DropIndexesRelatedToColumns<
			TSecondaryKeyRecord,
			TColumnRecord,
			TColumnNames
		>
	>;
	dropColumn(...columnNames: AtLeastOneString) {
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

	dropIndex<
		const TIndexNamesToDrop extends
			AtLeastOneIndexNameString<TSecondaryKeyRecord>,
	>(
		...names: TIndexNamesToDrop
	): MigrationBuilder<
		TColumnRecord,
		TPrimaryKey,
		DropIndexNameUnionFromIndexRecord<
			TSecondaryKeyRecord,
			TIndexNamesToDrop[number]
		>
	> {
		this.operations_.push({ op: new Set(names as never), type: "dropIndex" });

		return this;
	}

	renameColumn<
		const TColumnName extends keyof TColumnRecord & string,
		const TNewName extends string,
	>(
		this: IsColumnNameInUse<TNewName, TColumnRecord> extends false
			? IsSerialColumn<TColumnRecord[TColumnName]> extends true
				? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
				: IsColumnNamePartOfPrimaryKey<TPrimaryKey, TColumnName> extends true
					? CannotModifyColumnThatIsPartOfPrimaryKeyErrorMessage<TColumnName>
					: this
			: CreateUnableToRenameColumnErrorMessage<
					TColumnRecord,
					TColumnName,
					TNewName
				>,
		columnName: TColumnName,
		newName: TNewName,
	): MigrationBuilder<
		RenameColumnInColumnRecord<TColumnRecord, TColumnName, TNewName>,
		TPrimaryKey,
		RenameColumnLikesInIndexRecordForAffectedColumns<
			TSecondaryKeyRecord,
			TColumnName,
			TNewName
		>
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

	renameIndex<
		const TIndexNameToRename extends keyof TSecondaryKeyRecord & string,
		const TNewIndexName extends string,
	>(
		this: DoesIndexNameExistInIndexRecord<
			TSecondaryKeyRecord,
			TNewIndexName
		> extends true
			? CannotOverwriteExistingIndexErrorMessage<TNewIndexName>
			: this,

		indexName: TIndexNameToRename,
		newName: TNewIndexName,
	): MigrationBuilder<
		TColumnRecord,
		TPrimaryKey,
		RenameIndexInIndexRecord<
			TSecondaryKeyRecord,
			TIndexNameToRename,
			TNewIndexName
		>
	>;
	renameIndex(oldName: IdxName, newName: IdxName) {
		this.operations_.push({ op: { newName, oldName }, type: "renameIndex" });

		return this as never;
	}

	"~build"(): ReadonlyArray<MigrationOperation> {
		return this.operations_;
	}
}
