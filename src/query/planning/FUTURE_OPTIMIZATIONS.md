# Future Query Planning Optimizations
 
## `and()` condition

### Non-leftmost Column with Composite Index

Assuming a composite index like `index().on(cols.a, cols.b, cols.c, cols.d)`

- [] If the given column is not `cols.a`, but a column before it is not included with an `eq()` condition, but the column represents a small union of **known values** (e.g number unions like `1`, enum values like `"pending"`, booleans in general like `false`), then execute multiple index scans for each literal preceded before the actual query value and union their results.
    - e.g if `cols.a` can only store values in the union `"pending" | "processing" | "completed"`, `cols.b` can store any arbitrary number, and the query is `eq(cols.b, 50)`, then run the queries `index.get({ only: ["pending", 50] }), index.get({ only: ["processing", 50] }), index.get({ only: ["completed", 50] })`.
        - note that this should work for any range comparison query condition too, not just `eq()`.
    - by "small", I mean at most **5 total index scans** after expanding the known-value unions. For example, one column with 5 possible values, two columns with 2 and 2 values (4 scans), etc.

## `or` condition

- [] If **all** the sub-conditions are **indexed** value comparisons, prefer `getAllKeys()`, performing a union on the results, and then using `getMany()`.


## `inArray()` conditions

- [] If the condition targets a column with a **unique index** (either a primary key or a normal unique index), unconditionally execute parallel `.get()` queries for each value in the condition.
    - e.g for a condition `inArray(cols.a, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])`, execute 10 `get()` queries for each value to get no more than 10 results
- [] If the condition targets a column with a **non-unique index**, execute parallel `.getAll()` queries for each value when the number of values is small; otherwise scan the index and select entries whose keys are contained in the `inArray()` values.
  - by "small", start with **32 values** as a heuristic.
  - e.g `inArray(cols.status, ["pending", "processing", "completed"])` can execute 3 `getAll({ only: value })` queries.
  - for a larger `inArray()`, create a `Set` from the ids of comparison values (*pre-sorted*) and scan the index with a **cursor**, accepting entries whose id of the index key exists in the set. 
    - the cursor will be opened on the index with a range between the *smallest* and *largest* values in the set.
- [] Negated `inArray()` on columns with domains can normalised to the complement.
    - e.g for a condition `not(inArray(cols.a, [1, 2]))` where `cols.a` has a small domain like `1 | 2 | 3 | 4`, the condition can be normalised to `inArray(cols.a, [3, 4])`