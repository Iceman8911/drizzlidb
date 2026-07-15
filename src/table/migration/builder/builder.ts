// There are 5 types of operations in a migration; column creation, column deletion, column renaming, index creation, and index deletion

import type { Column, ColumnBuilder } from "@/column/base";
import type { CreateDrizzlidbErrorMessage } from "@/error";
import type {
	AtLeastOne,
	JoinUnion,
	Patch,
	Satisfies,
} from "@/shared/types/util";
import type { IdxBuilderCallback, IdxName } from "@/table/index-builder";
import type {
	MapColumnBuilderToColumns,
	TableColumnRecord,
} from "@/table/shared/column";
import {
	createMigrationAddColumnBuilder,
	type MigrationAddColumnResult,
} from "./add-column";

export type MigrationOperation = Satisfies<
	| { type: "addColumn"; op: MigrationAddColumnResult }
	| { type: "dropColumn"; op: ReadonlyArray<Column> }
	| { type: "addIndex"; op: IdxBuilderCallback }
	| { type: "dropIndex"; op: ReadonlyArray<IdxName> }
	| {
			type: "renameColumn";
			op: { column: Column; newName: string };
	  },
	{ type: keyof MigrationBuilder; op: unknown }
>;

type AddColumnBuilderFactory<
	TColumnRecord extends TableColumnRecord = TableColumnRecord,
> = ReturnType<typeof createMigrationAddColumnBuilder<TColumnRecord>>;

type AddBuilderToColumnRecord<
	TName extends string,
	TBuilder extends ColumnBuilder,
	TRecordToAppendTo extends TableColumnRecord,
> = TRecordToAppendTo & MapColumnBuilderToColumns<{ [K in TName]: TBuilder }>;

type CanColumnsBeRemoved<
	TColumns extends AtLeastOne<Column>,
	TColumnRecord extends TableColumnRecord,
> = TColumns[number]["name"] extends keyof TColumnRecord ? true : false;

type RemoveColumnsFromColumnRecord<
	TColumns extends AtLeastOne<Column>,
	TColumnRecord extends TableColumnRecord,
> = Omit<TColumnRecord, TColumns[number]["name"]>;

type CreateUnableToDropNonExistentColumnErrorMessage<
	TColumnsToDrop extends AtLeastOne<Column>,
	TColumnRecord extends TableColumnRecord,
> = CreateDrizzlidbErrorMessage<`Cannot drop a column named '${JoinUnion<TColumnsToDrop[number]["name"], " OR ">}'. At least one is missing in the existing columns '${JoinUnion<keyof TColumnRecord>}'`>;

type IsNewColumnNameUnique<
	TNewName extends string,
	TColumnRecord extends TableColumnRecord,
> = TNewName extends keyof TColumnRecord ? false : true;

type RenameColumnInColumnRecord<
	TColumn extends Column,
	TNewName extends string,
	TColumnRecord extends TableColumnRecord,
> = Omit<TColumnRecord, TColumn["name"]> & {
	[K in TNewName]: Patch<
		TColumnRecord[TColumn["name"]],
		{ readonly name: TNewName }
	>;
};

type CreateUnableToRenameColumnErrorMessage<
	TColumn extends Column,
	TConflictingName extends string,
	TColumnRecord extends TableColumnRecord,
> = CreateDrizzlidbErrorMessage<`Cannot rename column '${TColumn["name"]}' to '${TConflictingName}' because a it conflicts with a pre-existing column in '${JoinUnion<keyof TColumnRecord>}'`>;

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

	addIndex(cb: IdxBuilderCallback<TColumnRecord>): this {
		this.#operations.push({
			op: cb as IdxBuilderCallback,
			type: "addIndex",
		});

		return this;
	}

	/** Indexes of columns to be dropped with automatically be deleted. */
	dropColumn<TColumnsToDrop extends AtLeastOne<Column>>(
		this: CanColumnsBeRemoved<TColumnsToDrop, TColumnRecord> extends true
			? this
			: CreateUnableToDropNonExistentColumnErrorMessage<
					TColumnsToDrop,
					TColumnRecord
				>,
		...columns: TColumnsToDrop
	): MigrationBuilder<
		RemoveColumnsFromColumnRecord<TColumnsToDrop, TColumnRecord>
	> {
		// To appease typescript
		if (this instanceof MigrationBuilder)
			this.#operations.push({ op: columns, type: "dropColumn" });

		return this as never;
	}

	dropIndex(...names: ReadonlyArray<IdxName>): this {
		this.#operations.push({ op: names, type: "dropIndex" });

		return this;
	}

	renameColumn<TColumn extends Column, TNewName extends string>(
		this: IsNewColumnNameUnique<TNewName, TColumnRecord> extends true
			? this
			: CreateUnableToRenameColumnErrorMessage<
					TColumn,
					TNewName,
					TColumnRecord
				>,
		column: TColumn,
		newName: TNewName,
	): MigrationBuilder<
		RenameColumnInColumnRecord<TColumn, TNewName, TColumnRecord>
	> {
		// To appease typescript
		if (this instanceof MigrationBuilder)
			this.#operations.push({
				op: { column, newName },
				type: "renameColumn",
			});

		return this as never;
	}

	"~build"(): ReadonlyArray<MigrationOperation> {
		return this.#operations;
	}
}
