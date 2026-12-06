# TODO

## Query Builder
- [ ] Add `.references()` to builders
- [ ] Add `.explain()` for query builder plans
- [ ] Add `.keys()` to select builder (return only primary keys)
- [ ] Add `.after()` for pagination (after order/index API settles)
- [ ] Add `.distinct()` (low priority, needs clear result equality)
- [ ] Make delete builder throw if no `where` clause; add explicit `.all()` method
- [ ] Type-level check that `onConflict` `target` resolves to an actual unique constraint (both static and callback forms). Covers composite tuples from pk / unique skMap entries, leftmost-prefix + trailing-nullability semantics, and replaces the `as never` cast in onConflict with a proper resolved type
- [-] Make conditions (`eq`, `gt`, `lt`, `gte`, `lte`) accept table columns and expressions 
- [x] Add custom callback support to `OrderByConditions`
- [-] Add custom JS `where` condition
- [-] Make queries more composable
- [ ] Normalisation should never be necessary; an un-normalised query should produce the same result as the normalised variant. Normalisation (if we keep it) should simply reduce wasted work from sloppy queries.

## Column & Table
- [ ] Add `id`s to columns and tables (`${name}--${id}`)
- [ ] Make column builders immutable
- [ ] Make column and table names branded
- [-] Add column method for validating arbitrary values (mechanism exists; enforced during migrations but not live insert/update yet)
- [x] Ensure computed columns throw if indexed
- [ ] Make codecs incompatible with computations
- [ ] Detect circular column references at runtime and throw
- [ ] Move computed columns to a table-level `.computed(name, builder, (row) => value)` (inline in the builders literal can't be typed)
- [ ] Remove `~cfg.computation` and friends; computed columns are table-level, not a column flag
- [ ] Compute at read time only, never store; missing deps fail loudly on read
- [ ] Detect computed column cycles at read time (in-flight set during row resolution)
- [x] Ensure tables have unique names
- [x] Flatten `.default()` and `.update()` args to a single arg
- [x] Remove promisable support for `.default()`
- [ ] Remove column types
- [ ] Don't use `instanceof` for column builders / columns like ther serial one. Instead, use their type property as a discriminant so we don't bundle in what users may possible not use.
- [ ] Maybe add a table option for wiping existing tables. Most useful for dev work i think

## Migration & Schema
- [ ] Add `.replace()` to migrator (`.rename*` already done)
- [ ] Add `.recreate()` for destructive operations (alter PK, rename table)
- [ ] Normalize migration builder (remove add/alterColumn + dropColumn combos)
- [ ] Consider computed column behavior during migrations: dependent columns altered / renamed / dropped
- [ ] Pull existing index names from adapter during migrations to check inconsistencies
- [ ] Add table-level hooks (before/after create, update, delete) — also enables full-text search with multi-entry indexes
- [ ] Make boolean and bigint adapters have an `.indexable()` method over the `indexable` config property in thier factories

## Adapters
- [ ] Add KV adapter (memory adapter is complete)
- [ ] Add batch reading to IDB adapter (current `getMany` is per-key, not real batch)
- [x] Optimize adapter to create implicit transactions only when needed
- [ ] Store and cache transactions in schema adapter
- [ ] Speed up reads with in-memory caches (cache layer above adapters, configurable TTL, invalidation on writes)
- [ ] Provide memory fallback for IDB adapter to gracefully degrade when IDB is unavailable (e.g., Safari private mode)
- [x] Update adapter methods to accept optional transaction as last param
- [ ] Add method/config on IDB adapter for requesting storage persistence
- [ ] Make IDB factory and IDBKeyRange configurable in adapter
- [x] Allow multiple open DB connections (same version)
- [ ] Add adapters for concurrency / cross-tab communication (broadcast channel, localStorage + storage event)
- [ ] Add `AdapterInitializationError` for DB open failures (e.g., another tab holds lock)
- [ ] Trim storage adapter interfaces (especially table)
- [ ] Trim down column props
- [ ] Make adapters expose comparison method on schema for sorting
- [x] Use a single adapter test function for IDB/KV adapters

## Database Core
- [x] Implement the DB class
- [x] Add manual `db.open()`
- [x] Add opt-in hash verification for non-upgrades
- [ ] Add queuing on updates affecting the same primary keys
- [ ] Add hard delete for all table entries
- [ ] Add `.liveQuery()` and diff stream for observed queries
- [ ] Add `.whereKey()` using primary key (composite or not)
- [ ] Prefix all generated hashes/serialized strings with library version identifier (mechanism exists but unused)

## Indexing
- [x] Add composite + multi-entry index support
- [ ] Rows from multi-range index unions aren't globally index-ordered (segments concatenate in enumeration order), so sorting must be claimed only for single-range/single-key plans: gate the `doesIndexSatisfySorting` tiebreak in the `ideal-index.ts` comparators and `direction_` propagation in `plan-generation.ts` on `ranges_.length === 1`. Lift later by emitting ranges in adapter-key order (disjoint by construction, so sorted concatenation works) or via cursor range-walking for `inArray` (Dexie `anyOf` style, order-agnostic), then drop the gates
- [ ] Support partial indexes
- [ ] Store metatable map for column names and index names (optimization)
- [ ] Store separate internal properties for indexable full scans (e.g., nullish column meta)
- [ ] Prevent unwrapping in `like`/`ilike` if column is not indexed / primary constraint
- [ ] Consider making index metadata smaller (e.g omitting falsy boolean properties)
- [ ] Optimize more regexes and/or SQL pattern matching variants (e.g., extend beyond the existing `like`/`ilike` support with better index utilization and additional pattern operators)

## Type System
- [x] Revert to ultra type-safe API (already present)
- [x] Record index names on the type level
- [ ] Constrain `ColumnTypeEnum` via column builder generics
- [x] Encode column-like data into condition types

## Refactoring
- [x] Normalize all usages of `column` / `{column, path?}`
- [ ] Restructure / modularize with dynamic imports to minimize bundle size (partial — sparse dynamic imports exist)
- [ ] Add function to parse row data from a record of columns
- [x] Extract vital parts of stringified functions

## Testing
- [ ] Write more tests for each feature folder
- [ ] Use explicit index names in tests, unless specifically testing auto-generated name behaviour

## Constants & Utilities
- [ ] Document `MIN_KEY` (-Infinity) and `MAX_KEY` (nested array, depth set in `MAX_QUERY_RANGE_KEY_DEPTH` in `src/query/planning/constants.ts`) constants for querying
- [ ] Enforce `MAX_QUERY_RANGE_KEY` bounds at write/index time: reject stored composite keys that exceed the sentinel depth (preventing planner fallback), while preserving performance for scalar JSON/custom paths
- [ ] Import a ligthweight iterator polyfill like https://github.com/kwy404/itermoth and condiitonally import and install it only when native-equivalents do not exist
