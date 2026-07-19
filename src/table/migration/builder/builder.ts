import type { Column, ColumnBuilder } from "@/column/base";
import type { SerialColumn } from "@/column/serial";
import type {
	InferBuiltColumnType,
	InferColumnTypeAsObject,
	InferColumnTypeAsValue,
} from "@/column/shared/types/column-helpers";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type {
	AtLeastOne,
	GenericObject,
	JoinUnion,
	Patch,
} from "@/shared/types/util";
import type { IdxBuilderCallback, IdxName } from "@/table/index-builder";
import type {
	InferTableColumnRecordType,
	MapColumnBuilderToColumns,
	TableColumnRecord,
} from "@/table/shared/column";
import {
	createMigrationAddColumnBuilder,
	type MigrationAddColumnResult,
} from "./add-column";
import type { CreateUnsupportedSerialColumnErrorMessage } from "./shared";

export interface MigrationAddColumnOperation {
	op: MigrationAddColumnResult;
	type: "addColumn";
}

export interface MigrationDropColumnOperation {
	op: AtLeastOne<string>;
	type: "dropColumn";
}

export interface MigrationAddIndexOperation {
	op: IdxBuilderCallback;
	type: "addIndex";
}

export interface MigrationDropIndexOperation {
	op: ReadonlyArray<IdxName>;
	type: "dropIndex";
}

export interface MigrationAlterColumnOperation {
	op: {
		name: string;
		builder: ColumnBuilder;

		/** For optionally porting the data present in the column. The returned data is processed by the given column shape */
		transform?: (column: unknown) => unknown;
	};
	type: "alterColumn";
}

export interface MigrationRenameColumnOperation {
	op: { oldName: string; newName: string };
	type: "renameColumn";
}

export interface MigrationTransformRowsOperation {
	op: (row: GenericObject) => GenericObject;
	type: "transformRows";
}

export type MigrationOperation =
	| MigrationAddColumnOperation
	| MigrationDropColumnOperation
	| MigrationAddIndexOperation
	| MigrationDropIndexOperation
	| MigrationAlterColumnOperation
	| MigrationRenameColumnOperation
	| MigrationTransformRowsOperation;

type AtLeastOneColumnName<TColumnRecord extends TableColumnRecord> = AtLeastOne<
	keyof TColumnRecord & string
>;

type AddColumnBuilderFactory<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = ReturnType<typeof createMigrationAddColumnBuilder<TColumnRecord>>;

type AddBuilderToColumnRecord<
	TName extends string,
	TBuilder extends ColumnBuilder,
	TRecordToAppendTo extends TableColumnRecord,
> = TRecordToAppendTo & MapColumnBuilderToColumns<{ [K in TName]: TBuilder }>;

type AlterExistingColumnInColumnRecord<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord,
	TNewColumn extends Column,
> = Patch<TColumnRecord, { [K in TColumnName]: TNewColumn }>;

/**
 * `true` when the altered column rejects all user input (computed or generated
 * columns whose `insertMode` is `"absent"`). In that case the present data may
 * be discarded, so no `dataTransformer` is accepted either.
 */
type DoesAlteredColumnBlockInput<TAlteredColumn extends Column> =
	"absent" extends TAlteredColumn["~state"]["insertMode"] ? true : false;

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

type IsSerialColumn<
	TColumnRecord extends TableColumnRecord,
	TColumnName extends keyof TColumnRecord & string,
> = TColumnRecord[TColumnName] extends SerialColumn ? true : false;

type IsNewColumnNameUnique<
	TNewName extends string,
	TColumnRecord extends TableColumnRecord,
> = TNewName extends keyof TColumnRecord ? false : true;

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

export class MigrationBuilder<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> {
	#operations: MigrationOperation[] = [];

	addColumn<TColumnName extends string, TColumnBuilder extends ColumnBuilder>(
		adder: (
			builderFactory: AddColumnBuilderFactory<TColumnRecord>,
		) => MigrationAddColumnResult<{
			builder: TColumnBuilder;
			name: TColumnName;
			sourceColumns: TColumnRecord;
		}>,
	): MigrationBuilder<
		AddBuilderToColumnRecord<TColumnName, TColumnBuilder, TColumnRecord>
	> {
		const builderFactory = createMigrationAddColumnBuilder<TColumnRecord>();

		const result = adder(builderFactory);

		this.#operations.push({ op: result as never, type: "addColumn" });

		return this as never;
	}

	alterColumn<
		TColumnName extends keyof TColumnRecord & string,
		TNewBuilderToUse extends ColumnBuilder,
		TNewColumnToUse extends Column = InferBuiltColumnType<
			TNewBuilderToUse,
			TColumnName
		>,
	>(
		this: IsSerialColumn<TColumnRecord, TColumnName> extends true
			? CreateUnsupportedSerialColumnErrorMessage<TColumnName>
			: this,
		...args: DoesAlteredColumnBlockInput<TNewColumnToUse> extends true
			? [column: TColumnName, newBuilder: TNewBuilderToUse]
			: DoesAlteredColumnRequireDataTransformation<
						TColumnRecord[TColumnName],
						TNewColumnToUse
					> extends true
				? [
						column: TColumnName,
						newBuilder: TNewBuilderToUse,
						dataTransformer: (
							oldColumnData: InferColumnTypeAsValue<
								TColumnRecord[TColumnName],
								"select"
							>,
						) => InferColumnTypeAsValue<TNewColumnToUse, "insert">,
					]
				: [
						column: TColumnName,
						newBuilder: TNewBuilderToUse,
						dataTransformer?: (
							oldColumnData: InferColumnTypeAsValue<
								TColumnRecord[TColumnName],
								"select"
							>,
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
		this.#operations.push({
			op: {
				builder: newBuilder,
				name: columnName,
				transform: dataTransformer as never,
			},
			type: "alterColumn",
		});

		return this as never;
	}

	addIndex(cb: IdxBuilderCallback<TColumnRecord>): this {
		this.#operations.push({
			op: cb as IdxBuilderCallback,
			type: "addIndex",
		});

		return this;
	}

	/** Indexes of columns to be dropped with automatically be deleted. */
	dropColumn<TColumnNames extends AtLeastOneColumnName<TColumnRecord>>(
		this: CanColumnsBeDropped<TColumnRecord, TColumnNames> extends true
			? true extends IsSerialColumn<TColumnRecord, TColumnNames[number]>
				? CreateUnsupportedSerialColumnErrorMessage<
						JoinUnion<TColumnNames[number]>
					>
				: this
			: CreateUnableToDropNonExistentColumnErrorMessage<
					TColumnRecord,
					TColumnNames
				>,
		...columnNames: TColumnNames
	): MigrationBuilder<
		DropColumnsFromColumnRecord<TColumnRecord, TColumnNames>
	> {
		// To appease typescript
		if (this instanceof MigrationBuilder)
			this.#operations.push({
				op: columnNames,
				type: "dropColumn",
			});

		return this as never;
	}

	dropIndex(...names: ReadonlyArray<IdxName>): this {
		this.#operations.push({ op: names, type: "dropIndex" });

		return this;
	}

	renameColumn<
		TColumnName extends keyof TColumnRecord & string,
		TNewName extends string,
	>(
		this: IsNewColumnNameUnique<TNewName, TColumnRecord> extends true
			? true extends IsSerialColumn<TColumnRecord, TColumnName>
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
	> {
		// To appease typescript
		if (this instanceof MigrationBuilder)
			this.#operations.push({
				op: { newName, oldName: columnName },
				type: "renameColumn",
			});

		return this as never;
	}

	/** For arbitrary transformations on each row in the table. Returned data is inserted intot the row as-is without further validation or processing.
	 *
	 *  This is more of an escape hatch, so try to use this sparingly.
	 */
	transformRow(
		cb: (
			row: InferTableColumnRecordType<TColumnRecord, "select">,
		) => InferTableColumnRecordType<TColumnRecord, "select">,
	): this {
		this.#operations.push({ op: cb as never, type: "transformRows" });

		return this;
	}

	"~build"(): ReadonlyArray<MigrationOperation> {
		return this.#operations;
	}
}
