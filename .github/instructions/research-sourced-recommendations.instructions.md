---
name: research-sourced-recommendations
description: "Use when designing or recommending APIs, query semantics, storage behavior, index/key design, migrations, or implementation approaches in drizzlidb. Requires sourcing fresh answers from RDBMS ORMs & SQL builders (Drizzle, Prisma, Kysely, Sequelize, Knex, MikroORM), client-side & document databases (IndexedDB, Dexie, PouchDB, Firestore, WatermelonDB), wrappers & reactive stores (idb, localForage, RxDB, TinyBase, SignalDB, LokiJS), SQL-in-browser engines (PGlite, wa-sqlite, DuckDB-Wasm), KV drivers (unstorage) and CRDT/collab layers (Yjs, Automerge) — the client-side lane especially, because SQL concepts often do not map cleanly to IndexedDB/KV stores. Recommendations must include inline source citations."
applyTo: "src/**/*.ts"
---

# Source-Grounded Recommendations

Hard rule: before recommending any API surface, query-semantics change, or
storage/index approach in this repo, research **fresh, current-documentation**
sources. An unsourced recommendation is an unverified one.

## Who to consult (6 source families)

When recommending anything, check at least one source from the relevant
families below — and always include the client-side reality, not just SQL
precedent.

| Lane | Sources | Why |
|------|---------|-----|
| RDBMS ORMs & SQL builders | **Drizzle** (`orm.drizzle.team/docs/operators` — `eq/gt/gte/lt/lte/ne/inArray/notInArray/between/isNull/not/and/or/like/ilike`), **Prisma** (`prisma.io/docs/orm/prisma-client/queries` — `equals/not/in/lt/lte/gt/gte/contains/search`), **Kysely** (`kysely.dev/docs` — `where()`, `whereBetween`, `whereIn`, `whereNull`), **Sequelize** (`sequelize.org/docs/v6/core-concepts/model-querying-basics` — `Op.eq/ne/gt/gte/lt/lte/between/in/notIn/like/startsWith/endsWith/substring/iLike/regexp`), **Knex** (`knexjs.org/guide/query-builder.html` — `where`, `whereIn`, `whereBetween`, `whereNull`, `orderBy`, `limit/offset`), **MikroORM** (`mikro-orm.io/docs/query-conditions` — `$eq/$gt/$gte/$in/$lt/$lte/$ne/$nin/$like/$re` + `$and/$or/$not`), **Objection.js** (`vincit.github.io/objection.js` — SQL-friendly ORM / "relational query builder" on Knex, graph inserts/upserts, no custom DSL) | Reference semantics: filtering, indexing, ordering, unique constraints, conditions |
| Client-side / document stores | **Dexie** (`dexie.org/docs`), **IndexedDB** (MDN + W3C spec `w3c.github.io/IndexedDB`), **PouchDB/CouchDB Mango** (`pouchdb.com/guides/mango-queries.html`, `docs.couchdb.org/en/stable/api/database/find.html` — `$eq/$gt/$gte/$lt/$lte/$in/$nin/$ne/$not/$regex`), **MongoDB** (`mongodb.com/docs/manual/reference/operator/query/` — comparison + logical operators, type bracketing), **WatermelonDB** (`watermelondb.dev/docs/Query` — `Q.eq/Q.notEq/Q.gt/Q.gte/Q.lt/Q.lte/Q.between/Q.oneOf/Q.notIn/Q.like`, `Q.and/Q.or`, `sortBy/take/skip`, null behavior), **Firestore** (`firebase.google.com/docs/firestore/query-data/queries` — `==/</<=/>/>=/!=/in/not-in/array-contains(-any)`, `or()`, DNF disjunction cap 30, inequality implies order-by + field-existence) | Base storage reality drizzlidb sits on: keys, ranges, transactions, sparse indexes, versioning; Firestore shows a planner that *imposes* query-shape limits |
| Wrappers, embedded & reactive client DBs | **LocalForage** (`github.com/localForage/localForage` — async `getItem/setItem` across IndexedDB/WebSQL/localStorage, Blob/TypedArray/ArrayBuffer support), **idb** (`github.com/jakearchibald/idb` — promise wrapper, `openDB`/`getAllFromIndex`, transaction-lifetime gotcha), **RxDB** (`rxdb.info`, `github.com/pubkey/rxdb` — local-first reactive, `find({selector})`, `$` observables, storage-interface swap), **LokiJS** (`github.com/techfort/LokiJS` — in-memory NoSQL, binary indexes, dynamic views), **NeDB** (`github.com/louischatriot/nedb` — MongoDB-style embedded, `$lt/$lte/$gt/$gte/$in/$nin/$ne/$exists/$regex`, `ensureIndex`; **unmaintained — good reference, treat carefully**), **TinyBase** (`tinybase.org`, `github.com/tinyplex/tinybase` — reactive in-memory store, `createStore`, granular listeners, TinyQL query engine, persistence to IndexedDB), **SignalDB** (`github.com/maxnowack/signaldb` — reactive document store, Mongo-like `find/insert/updateOne/removeOne`), **JsStore** (`github.com/ujjwalguptaofficialjsstore` — SQL-like builder over IndexedDB, joins/groupBy, optional Web Worker) | How people actually model client-side data: reactive stores, in-memory+persistence, Mongo-adjacent selector APIs |
| SQL-in-browser | **PGlite** (`github.com/electric-sql/pglite` — WASM Postgres, `new PGlite('idb://my-pgdata')` persists to IndexedDB, 15.9k★/12.3M wk downloads), **DuckDB-Wasm** (`github.com/duckdb/duckdb-wasm` — OLAP/analytical SQL in-browser, reads Parquet/CSV/Arrow, experimental multithreading), **wa-sqlite** (`github.com/rhashimoto/wa-sqlite` — WASM SQLite, IndexedDB/OPFS virtual filesystems `IDBBatchAtomicVFS`/`OPFSAnyContextVFS`) | When a real SQL engine, not an ORM, is the right abstraction for a browser KV layer — and OLAP vs OLTP are different fits |
| Universal KV / storage drivers | **unstorage** (`unstorage.unjs.io` — one key-value API with 20+ drivers incl. localStorage/IndexedDB/OPFS/Deno KV), **StorageManager / OPFS spec** | The general-purpose KV seam drizzlidb's adapter layer can mirror |
| CRDT / realtime-collab data layers | **Yjs** (`github.com/yjs/yjs` — conflict-free shared types, `Y.Doc/Y.Map/Y.Array`, `y-indexeddb` persistence provider, 22.5k★/50K dependents, used by GitBook/Evernote/Proton Docs), **Automerge** (`github.com/automerge/automerge` — CRDT + sync protocol, Rust core → WASM/JS, "PostgreSQL for your local-first app"), **TinyBase `MergeableStore` / RxDB CRDT** (both listed above — CRDT-shaped sync) | Offline-multi-device model: when the layer must also *merge* writes across devices, consult how CRDT stores and their persistence providers model conflicts and tombstones |

A pattern that is correct in SQL may not map to how IndexedDB/Dexie/Mango/
LokiJS/TinyDB actually behave — always check the **client-side** family, and
prefer it when you'd otherwise force a SQL-only concept onto an IndexedDB/
KV table. See \"Translation care — SQL ⇒ client-side\" below for concrete
rules.

## Freshness

- Use **current or latest-stable** official docs. Do NOT rely on deprecated
  APIs (e.g., outdated IndexedDB patterns).
- Prefer, in order: spec → official docs → maintainer release notes → community
  (Stack Overflow, blogs) **only** when the higher tiers don't cover the point,
  and cite the underlying spec/code it refers to.

## Citation requirement

Every API or implementation recommendation that goes into an answer or a PR
description pairs the recommendation with **at least one inline source link**
(official/spec). If the recommendation synthesizes or diverges from a source,
say so explicitly rather than implying the source agrees.

## Translation care — SQL ⇒ client-side

Some SQL concepts do NOT have a direct IndexedDB/KV counterpart. When
recommending, check both:

1. **This repo's storage model**: `src/adapter/base/base.ts` — `StorageKeyRange`
   has `gt`/`lt`/`only` + `open` flags, **no `gte`/`lte`**; `StorageKey` may be
   string/number/Date/ArrayBuffer/TypedArray/array; composite vs multiEntry
   indexes behave differently in the in-memory adapter (`src/adapter/memory/`) —
   do not assume SQL index semantics.
2. **The real dev target**: e.g.:
   - SQL `BETWEEN` expects inclusive bounds → in IndexedDB you must emulate with
     `IDBKeyRange.bound(lower, upper, false, false)` — Dexie exposes
     `between()`, WatermelonDB `Q.between(10, 100)`, Sequelize `Op.between`,
     Knex `whereBetween` all encode inclusive range semantics explicitly.
   - Sparse index semantics: a null/missing indexed column is **never
     returned** from IndexedDB keys — so `isNull`-style filters cannot be
     answered from an index and need a scan. WatermelonDB documents this too:
     `Q.gt/gte/lt/lte/oneOf/notIn` treat `null` per SQLite — `null` is never
     less/greater than any value, so `null` must be queried explicitly
     (`Q.or([Q.where('status', Q.oneOf([...])), Q.where('status', null)])`).
   - Unique constraints: IndexedDB unique indexes are built per key path, so
     partial/expression-based uniques don't do what most ORMs assume. The
     same lack of partial/expression indexes holds for Mango/PouchDB — only
     simple fields (optionally nested) can be indexed; anything else falls
     back to in-memory filtering.
   - `orderBy` on a non-indexed column needs a range or full scan, since
     IndexedDB only sorts by index key — the same drives Mango: `sort` requires
     a matching index, and with no usable index PouchDB falls back to reading
     **all documents** via `allDocs()` then filtering in-memory, which it flags
     with a `warning` and an `explain()` endpoint. WatermelonDB mirrors this:
     `Q.sortBy` + `Q.skip`/`Q.take` only limit what is *loaded into memory*,
     it does not magically index.
   - Composite index leftmost-rule: both SQL (Drizzle/Prisma) and client
     indexes (Mango, IndexedDB) only serve a query when the indexed fields
     match in order — e.g. PouchDB shows `['name','age']` index cannot answer
     "all Marios aged >21" unless `name` is the leading key. Mirror this when
     choosing composite column order in our own planner.
   - `inArray`/`whereIn` in SQL (`IN (1,2,3)` — Drizzle `inArray`, Sequelize
     `Op.in`, Knex `whereIn`) has **no single-query client-side equivalent**:
     in IndexedDB you'd do `getMany(keys)` (Dexie `bulkGet` / IDB `getAll`)
     or an array of `only` ranges; in Mango it's `$in` (index-eligible).
     (See **Reinforcement** below for the tradeoff.)

When you state a precedence used by Drizzle/Kysely (e.g. how they model
`and`/`or`/`inArray`), relate it back to the storage layer in the same answer,
and cite the ORM docs + the IndexedDB/Dexie docs that tell you the client-side
reality.

## What people actually use (open source + community)

When choosing an API shape or picking an abstraction, don't just consult docs —
look at what open-source projects actually ship and what developers say in the
community. These are all open-source and actively used:

- **LocalForage** — ~4.6k+ stars, used by Mozilla, wraps IndexedDB (falls back
  to WebSQL/localStorage) behind a `localStorage`-like promise API. Shows the
  "lowest-common-denominator KV" pattern many web apps settle on.
- **idb** — Jake Archibald's minimal promise wrapper for IndexedDB (~1.19kB);
  the pattern of `openDB` + `getAllFromIndex` is what people reach for when
  they want direct IDB control without an ORM. Its docs warn about the
  **transaction-lifetime gotcha** (`await`ing a fetch mid-transaction closes it).
- **RxDB** — the most popular *reactive* client DB (~23k stars, 2.1k dependents),
  proves people want observable queries (`query.$`) + a storage layer you can
  swap (LocalStorage/IndexedDB/OPFS/LokiJS/Dexie/SQLite/FoundationDB/DenoKV).
- **PouchDB** — the reference client-side Mango (`find()`) implementation; its
  query planner is a concrete example of "index-eligible vs in-memory fallback".
- **TinyBase** — a reactive in-memory store with a `createStore()` table/cell
  API, granular listeners, and persistence to IndexedDB. 5.2k stars, used by
  Expo; ~7.3kB store. Strong argument that "small local store with listeners"
  is a pattern people actually adopt.
- **SignalDB** — reactive, Mongo-like client collection API (`Collection.find`,
  `updateOne`, `$set`) with sync adapters (React/Solid/Svelte/Vue), 675 stars.
- **LokiJS** — in-memory document DB (binary indexes, dynamic views) used by
  RxDB and many Electron apps when memory-only + sync is enough.
- **wa-sqlite** — WebAssembly SQLite with IDB/OPFS VFS, proving "just use SQL
  in the browser" is a real architectural choice people make when they truly
  need SQL features.
- **PGlite** — WASM *Postgres* (`new PGlite('idb://my-pgdata')` persists to
  IndexedDB), 15.9k★ / **12.3M weekly downloads**, with reactive/live-query
  primitives and extensions (pgvector, PostGIS). Strongest evidence yet that
  people will happily run a full SQL engine client-side when they need it.
- **DuckDB-Wasm** — analytical/OLAP SQL in the browser (reads Parquet/CSV/
  Arrow over HTTP or FileSystem APIs); 2.1k★. Shows OLAP vs OLTP are different
  fits — query shape, not just "SQL or not", should drive the choice.
- **Firestore** — a hugely-used cloud/local-reactive document store with a
  query model that *imposes* hard limits (`in` ≤10, `not-in` excludes missing
  fields, inequality implies order-by, DNF disjunction cap 30). Useful contrast:
  some engines solve "query planning" by simply rejecting unsupported shapes.
- **JsStore** — a SQL-like wrapper over IndexedDB (`select/insert/update/
  remove`, joins, groupBy, runs in/without a Web Worker, IDBStudio debugger);
  891★, 460 dependents. A concrete example of "people did learn to like SQL-ish
  DSLs on top of IndexedDB."
- **Yjs** — the dominant CRDT for offline-first collaboration (22.5k★, 50K
  dependents: GitBook, Evernote, Proton Docs, Notion-adjacent apps). Its
  `y-indexeddb` persistence provider shows "store CRDT update-log in IndexedDB,
  reconcile diffs on load" — a distinct pattern from row-based ORM storage.
- **unstorage** — the generic KV seam (20+ drivers) behind Nuxt; a blueprint
  for what a "swap-able storage driver" interface should look like.

## Community threads (sentiment, not authority)

HN/Reddit threads are fair sources for *how developers feel* about these options
— but they are **soft signal**, never the primary citation for an API claim.
Any claim drawn from a thread must be cross-checked against a source from the
families above. Cite threads only as supporting color:

1. Official docs/spec (hard facts)
2. Maintainer release notes / changelogs (why + breaking changes)
3. Open-source source code (what actually ships)
4. Community (Reddit/HN/StackOverflow) — for maturity, pitfalls, and "people
   actually pick X over Y" — and cross-check against a hard source when you
   cite it.

## Reinforcement

- Unsourced recommendation → treated as unfinished; ask yourself "what would
  Drizzle/Kysely/Dexie/PouchDB/RxDB do here, and what does IndexedDB actually
  allow?"
- When "obvious" patterns collide (e.g. `inArray` vs. multi-get batch reads),
  show the tradeoff with sources for both sides.
- **Prefer the closest real prior art over inventing.** If an established
  wrapper (Dexie, idb, localForage), a relational engine (SQLite/wa-sqlite,
  PGlite), or a reactive store (RxDB/TinyBase/SignalDB/WatermelonDB) already
  solved a problem, borrow/reference their pattern and link it — do not
  re-invent query semantics people already standardized on.
- Check the docs' own **null-handling notes** — each ecosystem (SQLite-backed
  WatermelonDB, IDB key ranges, mango selectors, SQL `NULL`, NeDB `$exists`,
  LokiJS `$eq`) treats null/missing differently; never assume "null is just a
  value".
- **Bundle/metadata angle.** Some of these libraries are tiny or unmaintained
  (NeDB is unmaintained — cite it as a *reference*, not a recommendation).
  Prefer the maintained sibling or note when it's fine as prior art only.

## Flexibility

For pure-opinion or discussion-level questions (e.g. "do you prefer X over Y?"),
this research-and-cite rule relaxes; keep citations proportional to the
specificity of the recommendation. **The relaxation never applies to
API/implementation recommendations for this repo's code** — those always
require a fresh source in the relevant family. For design questions, cite at
least one alternative pattern that actually exists somewhere in the families
above, so the answer isn't an abstract invention.