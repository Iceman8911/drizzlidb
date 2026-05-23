# Migration

A migration in Drizzlidb consists of a collection of `operations` that can be executed incrementally without recreating the table[^1]. An operation is a single schema transformation step executed within a migration. These operations describe actions such as adding or deleting columns and indexes. 

Note that:

- A table stores migrations in an internal array when the `.migrate()` method is called. 
- Every migration bumps the table's final version by 1, i.e 1 migration results in version 2, 2 migrations result in version 3, etc.
- Every successive operation in a migration relies on the altered state produced by the previous operation. That is, if an operation added a column `seed`, the next operation expects that `seed` will exist as a column and in the table's row data.
- All migrations are carried out in a single transaction.
	- Either ALL data is migrated, or nothing happens.

## Process

On a high level, all migrations are run and applied per row (since it's more efficient than running a single migration on all rows before applying the next migration). The order of operations is roughly:

- Calculate what `relevantMigrations` to perform based on the table's stored version metadata, and its final version after `allMigrations` are carried out (i.e `migrations.length + 1`).
- Perform preliminary operations that do not rely on row data in the table such as index migrations[^2] or calculating the finalized column record shape.
	- Loop through `relevantMigrations`.
		- Loop through each `operation`.
			- Migrate the indexes.
	- Compute an object containing the finalized `migratedColumnRecord` as well as the version number migrated to. This will be the return value of the migration function.
- Perform the actual data migration.
	- Loop through every `row` in the table.  
		- Store a temporary copy of the `row` (`tempRow`).
		- For each `row`, loop through all the migrations in `relevantMigrations`.
			- For every `operation` in the migration, mutate `tempRow` to either add a new column with its initialization value or remove existing columns.
				- This way, successive operations work on the results of previous ones.
				- At the end of all `operations`, write the migrated `tempRow` back into the adapter.
- Persist the finalized table version metadata.
- In the table, empty the migrations array (since there's no need to hold them in memory), and replace the table's column record with the newly migrated one.

## Validation Invariants

- Migration validation fails when:
	- Primary key constraints are attempted to be edited.
	- Required column dependencies referenced during add `operations` are missing or undefined.
	- Required initialization values are missing for column types that require them during add `operations`.

## Implementation Notes

- Minimize iterations as much as possible without compromising readability.
- Separate tables may be migrated concurrently depending on adapter capabilities.
	- However, all operations and migrations within a single table execute sequentially and must await completion of the previous step.
- Avoid de-optimization pitfalls like `delete`.


[^1]: Doesn't require a full table rebuild (e.g. doesn't change primary key constraints, rename the table, etc)

[^2]: This assumes the underlying adapter supports sparse indexes or equivalent behavior where indexed fields are allowed to be absent from some rows.
