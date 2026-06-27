# Drizzlidb — Roadmap & Backlog

A prioritized list of work items across the codebase.
Each item lists its current state (`❌ not started`, `🚧 in progress / partial`, `✅ done`), the most relevant files, and a brief justification for its priority tier.
Items within a tier are roughly ordered by expected impact.

Priority legend:

- **P0 — Blocking / correctness bugs.** Things that are broken right now and prevent the lib from being used end-to-end.
- **P1 — Core feature gaps.** Needed for a usable first release.
- **P2 — Ergonomics & API polish.** Quality-of-life improvements on existing surfaces.
- **P3 — Adapter & infra hardening.** Performance, robustness, additional backends.
- **P4 — Architecture / design experiments.** Things to explore or revisit, not committed to.

> Verify the "Current state" of each item before starting — some may have moved on since this file was last updated. When an item is finished, move it under **Done** at the bottom (or delete) and update the relevant repo memory notes.

---

## P0 — Blocking / correctness bugs

- [ ] **Fix `getIdxType` callers in query strategy code** ❌
  - `packages/core/src/query/strategy.ts`, `array-of-matches.ts` still call `idxType.type` on what `getIdxType` now returns as a `ReadonlyArray<ColumnIndexType>`. 4 broken call sites.
  - Also pre-existing TS errors in `strategy.ts`: missing `./constants` import, unresolved `LikeCondition`, missing `isValueDirectlyIndexableInAdapter`.
  - Per repo memory this is the single biggest blocker to a working query layer. Without it the whole query path is uncompilable.

- [ ] **Enforce computed-vs-primary incompatibility at build time** ❌
  - `packages/core/src/column/base.ts`: `.computed()` (line ~147) and `.primary()` (line ~271) are **not** mutually blocked. A computed PK is semantically broken (computed cols are excluded from inserts, so the inline-key contract would break) and read paths don't uniformly resolve computed cols before extracting the PK.
  - Per repo memory ("Computed + Primary is NOT mutually blocked at build time"). Add a build-time guard.

---

## P1 — Core feature gaps

- [ ] **Implement table-level hooks (before/after create/update/delete)** ❌
  - `packages/core/src/table/table.ts`, `packages/core/src/database/database.ts`.
  - Needed both as a general primitive AND as the implementation vehicle for **full-text search via multiEntry indexes** (see https://gist.github.com/inexorabletash/a279f03ab5610817c0540c83857e4295).
  - `DrizzlidbDatabaseConfig.hooks` already defines `onConnect/onClose/onTrxStart/onTrxStop` but **no per-table, per-mutation hooks** exist yet.

- [ ] **Add `.references()` to column builders** ❌
  - `packages/core/src/column/base.ts`. Docs/comments reference it (e.g. line 141 "Overrides `.default`... Only use the reference to the table that owns this") but no `references()` method exists on the base builder.
  - Foreign-key-ish ergonomics; for v1 likely type-only (referential integrity enforcement can come later).

- [ ] **Migration `.recreate()` for destructive ops (rename table / alter PK)** ❌
  - `packages/core/src/migration/builder.ts`, `executor.ts`. The executor already **suggests** `.recreate()` in 3 error messages (executor.ts:72, 131, 194) but the method doesn't exist yet.
  - Needed because IDB can't alter an inline `keyPath` in place — recreation is the only correct path.

- [ ] **Migration `.rename()` and `.replace()`** ❌
  - `packages/core/src/migration/builder.ts`. Builder currently exposes only `.add()`, `.drop()`, `.index()`. No way to rename a column/table or do a wholesale replace.

- [ ] **`columnType` field on index args (arrays/json support)** 🚧
  - Per repo memory decision (June 2026): add `columnType` (NOT `type`) to index args, required for Array/Json, defaulted to the column's own `~type` for scalars. **Mandatory `typeof` guard** on the normalization path.
  - Currently `ColumnTypeEnum` is referenced widely (`packages/core/src/column/*`, `packages/adapter/idb/normalization/`) but the per-index `columnType` plumbing is NOT in place. Scalar API must stay additive/non-breaking. **EXCLUDE Custom** (its `codec.toDb` already transforms).

- [ ] **Computed columns: ensure data is initialized in the query execution path** 🚧
  - `packages/core/src/column/base.ts` (`.computed()`), query execution. Only the full-scan handler resolves computed cols (via `resolveComputedTableColumns`); indexed `getAll` paths do **not**. Read coverage is uneven — a real bug for indexed reads.
  - Tightly related to the P0 build-time guard above.

---

## P2 — Ergonomics & API polish

- [ ] **Callback-based `.update()` for ergonomic array/object alteration** ❌
  - `packages/core/src/query-builder/update.ts`. `set()` (line 32) only accepts a static object. Add an overload that takes `(current) => next` and internally fetches the row, mutates, and writes. Avoids the manual read-modify-write dance for merging into arrays/objects.

- [ ] **Flatten `.default()` and `.update()` args to a single arg** 🤔 proposal
  - `packages/core/src/column/base.ts:182 / 317`. Today they take a wrapped `{ value }`-style arg (see doc comments like `.default({ value })`). Flattening to a bare positional arg is a breaking change — confirm it's wanted before doing it.

- [ ] **Remove `RandName` and defer its use cases to resolved-on-build callbacks** ❌
  - Not currently found in-tree, but the original intent was a "generate a random name later" affordance. Replace any remaining uses with callbacks that resolve a name at build time on the built column.

- [ ] **Condition classes with `.deriveIds()` for matching** 🚧 partial
  - `packages/core/src/query/conditions/where.ts`. Conditions are already classes (`AndCondition`, `EqualityCondition`, `LikeCondition`, etc. at lines 224-399) with typed IDs (`ConditionId`, `ConditionColumnLikeId`, `ConditionValueId`). Add a uniform `deriveIds()` method so strategies can build matching sets generically.

- [ ] **Custom-JS `where` condition for arbitrary predicates** ❌
  - `packages/core/src/query/conditions/where.ts`. No "custom callback" condition class (`grep "custom"` returns nothing). Useful for ad-hoc filters that fall back to full scans.

- [ ] **Allow custom JS callbacks for ordering in query builders** ❌
  - `packages/core/src/query/conditions/order-by.ts` + query builder. Today ordering is tied to indexes; allow a `(a, b) => number` sort callback.

- [ ] **Make computed columns throw if attempted to be indexed (single or composite)** ❌
  - `packages/core/src/column/base.ts`. Computed columns are derived/not persisted, so indexing them is nonsensical. Add a build-time throw.

- [ ] **Prevent `like`/`ilike` unwrapping when column isn't indexed / a PK constraint** ❌
  - `packages/core/src/query/conditions/where.ts` (`LikeCondition`, line ~370). Currently unwraps regardless of indexability, which degrades to a full scan silently. Either block or document.

- [ ] **Normalize all `{column}` / `{column, path?}` usages to a single shape** 🚧 partial
  - Scattered across `packages/core/src/**`. Inconsistent — some sites take `column`, others `{ column, path? }`. Pick one and apply everywhere.

---

## P3 — Adapter & infra hardening

- [ ] **Add implicit (auto-created) transactions in the adapter** ❌
  - `packages/adapter/idb/storage-adapter.ts`. `trx()` is the only way to run a transaction; there's no "create one if none exists, reuse if one does" logic. Wire it so query builders can pass-through an ambient transaction.

- [ ] **Adapter (schema) methods accept an optional transaction as last param** ❌
  - `packages/adapter/idb/storage-schema.ts`, `storage-table.ts`. Today `IdbStorageTable` is bound to a single `#objectStore`. Add optional `trx?` param so callers can attach to an existing transaction instead of opening a new one.

- [ ] **Store & cache transactions in the schema adapter** ❌
  - `packages/adapter/idb/storage-schema.ts`. No transaction cache. Caching avoids re-opening object stores per call (perf + correctness for cross-table writes).

- [ ] **Batch reading in the idb adapter** ❌
  - `packages/adapter/idb/storage-table.ts`. `addMany()` exists but there's no `getMany`/`getAll(keys)` batch-read. IDB supports `getAllKeys`/cursor batching; expose it.

- [ ] **Use iterators for `getAll()`/`getAllKeys()` instead of eager array collection** ❌
  - `packages/adapter/idb/storage-table.ts`, `packages/adapter/base/base.ts`. Instead of eagerly collecting all results into an array at the boundary, return an iterator (or async generator) and let callers convert to `Array` only when needed. Reduces memory pressure for large result sets and enables early termination (`break`/`some`/`every`).

- [ ] **`navigator.storage.persist()` opt-in for the idb adapter** ❌
  - `packages/adapter/idb/storage-driver.ts` + `shared/config.ts`. Add an adapter config/method to request durable persistence (prevents eviction).

- [ ] **`IDBFactory` / `IDBKeyRange` are not configurable** ❌
  - `packages/adapter/idb/shared/config.ts`. Hardcoded to global `indexedDB`/`IDBKeyRange`. Make them injectable so tests/fakes/shards can pass their own (RxDB/sharding pattern).

- [ ] **Support multiple concurrent open DB connections (same version)** ❌
  - `packages/adapter/idb/storage-driver.ts` + `shared/state.ts` (`openedDatabases`). Currently assumes a single handle per name. Allow concurrent readers of the same version.

- [ ] **`AdapterInitializationError` for failed open (lock held / version skew)** ❌
  - `packages/error/src/error.ts`. No specific code — falls back to generic `AdapterError`. Add a discriminated code so callers (esp. cross-tab) can detect "another tab holds the lock".

- [ ] **Expose a `comparison` method on the adapter schema for sorting** ❌
  - `packages/adapter/idb/storage-index.ts`, `storage-schema.ts`. There's no `compare`/`sort` surface (`grep` for `comparison|compare|sort` returns nothing). Useful for cross-adapter ordering parity.

- [ ] **Store a metatable map: column names → set of index names that include them** ❌
  - `packages/core/src/table/metadata.ts` / table.ts. Optimization — today `~compositeIdxMap` (`table.ts:82`) covers composite lookups but not the general column→all-indexes cache. Caching makes index selection faster.

- [ ] **Single shared adapter test harness, parameterized by driver** ✅ (preliminary) — extend to kv/memory
  - `packages/adapter/base/test.ts` exports `runAdapterTests({ driver })`; `idb/idb.test.ts` already calls it. Extend the **new** `kv` and `memory` adapters through the same harness once they exist.

- [ ] **Trim the `StorageTable` / adapter surface** ❌
  - `packages/adapter/base/base.ts`. Review whether everything in `StorageTable` / `StorageSchema` is actually needed by the core; audit and cut dead methods.

- [ ] **Trim down column props** ❌
  - `packages/core/src/column/base.ts`. `ColumnConfig_BaseColumnBuilder` has grown; prune unused/overlapping fields.

---

## P4 — Architecture / design experiments

- [ ] **Evaluate whether `Type` in the column builder helper is worth it** 🤔 proposal
  - e.g. `binary.ts:23/98` defines `WithType<...>` / `.type(...)` override on the builder. Decide if the generic override pattern pulls its weight, or if it should be removed.

- [ ] **Decide if "column types" should be removed entirely** 🤔 proposal
  - `ColumnTypeEnum` (`packages/core/src/column/shared/enum.ts`) is referenced everywhere. If `columnType` per-index (P1) + codecs fully cover type information, the engine-wide `ColumnTypeEnum` may be redundant. Needs an ADR before touching — very invasive.

- [ ] **Constrain `ColumnTypeEnum` per builder: only require on `Array`(unless `length`), `Custom`, `Json`; narrow the enum member to match the `path` type** 🤔 proposal
  - `packages/core/src/column/array.ts:179/184`, `json.ts`, `custom.ts:162`. Today the type is free-form; narrowing e.g. `ColumnTypeEnum.String` only allowed for `foo.stringProp` would make it statically safe.

- [ ] **Add per-column and per-table numeric `id`s → `${name}--${id}`** 🤔 proposal
  - `packages/core/src/column/base.ts:506`. Currently `id = table:[name]_column:[name]`. Evaluate encoding a numeric id for stable cross-rename identity (helps migrations). **Breaking id format change.**

- [ ] **Consider dropping `Promisable` support for `.default()`** 🤔 proposal
  - `packages/core/src/column/base.ts:182`. `.default()` may be invoked during DB open/upgrade where async isn't safe (IDB auto-commit risk, see `storage-adapter.ts` note). If so, sync-only is safer.

- [ ] **Full-scan optimization: store internal properties for nullish columns so they're indexable** 🤔 proposal
  - `packages/adapter/idb/storage-table.ts` (`attachMetadataToRow`). IDB doesn't index `null`/`undefined`. Consider shadowing nullish values into a marker so full scans can be avoided.

- [ ] **Cross-tab / concurrency adapters: BroadcastChannel, localStorage + storage event, etc.** 🤔 proposal
  - New `packages/adapter/concurrency/` adapters. Needed for multi-tab cache invalidation / messaging. Decide on the contract first.

- [ ] **Memory & KV adapters** 🚧 partial
  - `packages/adapter/memory/index.ts` is currently a **stub** that returns `new IdbStorageDriver()` over `fake-indexeddb`. `packages/adapter/kv/` is **empty**. Build real implementations gated behind the shared adapter test harness. 

---

## Test coverage

- [ ] **Write more tests for each feature folder** 🚧 partial
  - Most `packages/core/src/column/*.test.ts` exist; `query/`, `query-builder/`, `migration/` coverage is thinner. As each P1/P2 item lands, add a co-located test file following the existing `*.test.ts` pattern (see repo memory for fixtures/helpers).

---

## Cross-cutting refactor

- [ ] **Heavy refactor: the code is beginning to rot; further modularize + heavy use of dynamic imports to minimize bundle impact** 🤔 proposal
  - The `database.ts` already uses one defensive dynamic import (migration executor). Extend that pattern broadly (`query/strategy/*`, custom/codec code paths) so consumers only pay for what they use. **Do AFTER** P1 features land, not before — refactoring on a moving target is wasted work.

---

## Done

_(Move completed items here with a short note + PR/commit reference, or delete them.)_

---

## How priorities were assigned

- **P0** = currently uncompilable / correctness bugs surfaced by repo memory.
- **P1** = landmines users will hit immediately (`references`, `recreate`, hooks, computed-cols-in-indexed-reads) and the `columnType` decision that's already been ratified in repo memory.
- **P2** = ergonomic asks; most are small, additive, or pure design decisions.
- **P3** = behind-the-scenes robustness; not user-visible features but essential for production.
- **P4** = open design questions that warrant an ADR and shouldn't block releases.
