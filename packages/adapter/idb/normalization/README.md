# Bigint & Boolean Indexing in IndexedDB Adapter

## The Problem

IndexedDB cannot index `bigint` or `boolean` values — they are not valid IDB key types. This means columns of these types, or nested fields within `Array`/`Json`/`Custom` columns that contain them, cannot be queried via indexes.

Drizzlidb solves this with a **hidden shadow column** mechanism: boolean and bigint values are encoded into IDB-compatible types, stored in a metadata sidecar on each row, and index key paths are transparently redirected to point at the shadow copies.

---

## Encoding

| Source type | Encoded form | Notes |
|---|---|---|
| `boolean` | `0` (`false`) or `1` (`true`) | Simple numeric mapping |
| `bigint` | `Uint8Array` — length-prefixed, sign-flipped, big-endian | Preserves native IDB binary ordering.|

The bigint encoding uses three segments:

1. **Prefix byte** — distinguishes zero, positive, and negative; also encodes the length-field size.
2. **Length field** — number of magnitude bytes (big-endian).
3. **Magnitude** — sign-flipped big-endian bytes so that IDB's binary comparison matches numeric ordering.

---

## Redirect Flow

```
Schema time:
  createIndex({ keyPath: "flag", options: { type: { column: Boolean } } })
  → keyPath "flag" → "__drizzlidb_row_meta__.idx.flag"

Write time (add/put):
  row = { id: 1, flag: false }
  → attachMetadataToRow reads "flag" → encodes false→0
  → row becomes { id: 1, flag: false, __drizzlidb_row_meta__: { idx: { flag: 0 } } }
  → IDB stores row, index entry keyed by 0

Read time (get / getAll / scan / index.get):
  → stripMeta: false (default) → __drizzlidb_row_meta__ present in results
  → stripMeta: true            → __drizzlidb_row_meta__ removed before returning

Query time (index.get(false), index.get(42n), range queries):
  → getIndexableFromAdapterKey encodes the query key symmetrically
    (false → 0, 42n → Uint8Array)
  → IDB lookup uses encoded key against the shadow index
```

---

## Supported Column Types

| Column type | Redirect trigger |
|---|---|
| `Bigint` | Always — scalar bigint columns |
| `Boolean` | Always — scalar boolean columns |
| `Array` | When `nested` contains `Bigint` or `Boolean` |
| `Json` | When `nested` contains `Bigint` or `Boolean` |
| `Custom` | When `nested` contains `Bigint` or `Boolean` (note: `Custom` double-encodes via its codec, so the redirect sees the codec's output) |
| `String`, `Number`, `Date`, `Binary` | Never — natively indexable |

---

## Reopen Behavior

The shadow-column map (`redirectableColumnPaths`) is **reconstructed on every database open** by introspecting existing object store and index keyPaths. Any keyPath starting with `__drizzlidb_row_meta__.idx.` is decoded back to its original path.

This means **no persisted schema is needed** — the adapter discovers what needs redirecting purely from the database structure.

---

## `stripMeta` Guidance

| Setting | Behavior | When to use |
|---|---|---|
| `false` (default) | `__drizzlidb_row_meta__` field present on all returned rows from `get`, `getAll`, `scan`, and `index.get` | Development, debugging, or when you need the metadata |
| `true` | Metadata stripped from `get`, `getAll`, `scan`, and `index.get` results | Production, metaprogramming-sensitive code, or when `Object.keys()` semantics matter |

> **Performance trade-off:** stripping requires copying each row object and omitting the meta field. For high-throughput scans, leaving `stripMeta: false` avoids this overhead per row.

---

## Performance & Limitations

- **Write overhead:** every redirected write reads N keyPaths via traversal to extract values for the shadow column.
- **Encoding overhead:** bigint encoding produces variable-length `Uint8Array` values. IDB binary comparison is slightly slower than native numeric comparison but preserves correct numeric ordering.
- **No decode path:** All query keys are encoded symmetrically with the write path, so IDB lookups work directly against the shadow index without a decode step.
- **Null values at a redirected path** are stored on the row but silently omitted from the index (same as IDB's native behavior for sparse index entries).
- **Custom column caveat:** when the codec runs *before* the adapter sees the row (e.g. for `Custom`), the redirect observes the codec's output. This is intentional but means custom transformations must themselves produce IDB-compatible types if you also want indexing on them.
