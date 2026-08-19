import type { UnionLength, ValueOf } from "type-fest";
import type { Column } from "@/column/base";
import type { InferColumnSelectTypeAsObject } from "@/column/shared/types/column-helpers";
import type {
	ReadonlyTableColumnRecord,
	ReadonlyTableRecord,
} from "../../table/shared/types/column";

/** Describes any valid argument to `.select()` / `.returning()` and represents any arbitrarily nested column schema for returning custom outputs */
export interface CustomDataReturnShapeColumnSchema<
	TColumn extends Column = Column,
> {
	readonly [name: string]: CustomDataReturnShapeColumnSchema<TColumn> | TColumn;
}

type DoesTableRecordContainOnlyOneTable<
	TTableRecord extends ReadonlyTableRecord,
> = 1 extends UnionLength<keyof TTableRecord> ? true : false;

/** So { users: UsersTable } becomes { <Column record in UsersTable> }, { users: UsersTable, posts: PostsTable } becomes { users: <Column record in UsersTable>, posts: <Column record in PostsTable> } */
export type ExposeColumnsInTableRecordAtTopLevel<
	TTableRecord extends ReadonlyTableRecord,
> =
	DoesTableRecordContainOnlyOneTable<TTableRecord> extends true
		? TTableRecord[string]["columns"]
		: {
				[KTableName in keyof TTableRecord]: TTableRecord[KTableName]["columns"];
			};

/** A record of table names pointing to column records for pre-existing tables */
interface StrippedTableColumnRecord {
	readonly [x: string]: ReadonlyTableColumnRecord;
}

/** Either a record of column records, or a record directly containing the records */
export type PossibleTableColumnRecord =
	| StrippedTableColumnRecord
	| ReadonlyTableColumnRecord;

export type NormalizedDataReturnShapeColumnSchema = {
	column_: Column;

	/** The path to the property in the normalized output */
	keyPath_: string;
};

/** A normalized view of {CustomDataReturnShapeColumnSchema} */
export type NormalizedDataReturnShapeColumnSchemaArray =
	ReadonlyArray<NormalizedDataReturnShapeColumnSchema>;

export type InferPossibleCustomDataReturnShapeColumnSchemaSelectType<
	TSchema extends CustomDataReturnShapeColumnSchema,
> = {
	[K in keyof TSchema]: TSchema[K] extends Column
		? ValueOf<InferColumnSelectTypeAsObject<TSchema[K]>>
		: TSchema[K] extends CustomDataReturnShapeColumnSchema
			? InferPossibleCustomDataReturnShapeColumnSchemaSelectType<TSchema[K]>
			: never;
};
