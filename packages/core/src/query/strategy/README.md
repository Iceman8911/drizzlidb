	# Query Strategy

For ergonomic table filtering, Drizzlidb employs an SQL-inspired `.where()` method on all it's query builders. This method takes in a condition (which may also contain nested conditions) and, during execution, evaluates the given conditions into optimized plans[^1].

Conditions are simple flat objects, which mentally resolve to boolean results, that the query engine iterates over to find the most optimal way of filtering data from the underlying adapters. Depending on the types of columns used in the query, primary keys or indexes may be used for efficiency but for non-indexed columns or queries beyond simple ranges, a full table scan may be required.

## Types of Conditions

### Value Comparison

Consisting of `gt`, `gte`, `eq`, `lt`, `lte`, `inArray`, `like`, and `ilike`, these compare the values of columns with a user-given value, e.g `gte(age, 28)`, `inArray(name, ["Bob", "Frank"])`, `like(title, "Captain%")`. They are the *core* conditions that **must**[^2] always be included directly or indirectly.

### Logic Comparison

Consisting of `and` and `or`, these compare the truthiness of two or more conditions, e.g `and(eq(name))`.

### Negation

Consisting of just `not`, it inverts the result of any given condition, e.g `not(eq(money, 123456789n))`.

## Query Strategy Steps

The steps in the query strategy are as follows:

- [[#Query Normalization]]
- [[#Query Validation]]
- [[#Plan Creation]]
- [[#Plan Caching]]
- [[#Plan Execution]]

### Query Normalization

The first step is to normalize and *simplify*[^4] queries as much as possible. For example, these queries can be normalized to:

```ts
and(gte(foo, 18), gt(foo, 21));
and(gt(foo, 12), gte(foo, 24));
and(gt(foo, 13), lt(foo, 45), gte(foo, 6));

and(lte(bar, 34), lt(bar, 23));
and(lt(bar, 13), lte(bar, 5));
and(lt(bar, 87), gt(bar, 25), lte(bar, 50));
```

can be normalized to:

```ts
gt(21);
gte(24);
and(gt(foo, 13), lt(foo, 45));

lt(23);
lte(5);
and(gt(bar, 25), lte(bar, 50));
```

The rules are:

#### `not` condition

- remove redundant negations first.
	- i.e
		- `not(not(eq(foo, 1)))` -> `eq(foo, 1)`.
		- `not(not(not(eq(foo, 1))))` -> `not(eq(foo, 1))`.
		- `not(not(not(not(not(not(eq(foo, 1)))))))` -> `eq(foo, 1)`.
- push `not` down through logical operators using De Morgan's laws.
	- i.e
		- `not(and(A, B))` -> `or(not(A), not(B))`.
		- `not(or(A, B))` -> `and(not(A), not(B))`.
- invert leaf comparisons when possible.
	- i.e
		- `not(gt(foo, 1))` -> `lte(foo, 1)`.
		- `not(gte(foo, 1))` -> `lt(foo, 1)`.
		- `not(lt(bar, "A"))` -> `gte(bar, "A")`.
		- `not(lte(bar, "A"))` -> `gt(bar, "A")`.
- convert `not(eq(...))` into a bounded `or` so it can be simplified by the `or` rules.
	- i.e
		- `not(eq(foo, 1))` -> `or(gt(foo, 1), lt(foo, 1))`. 

#### `like` & `ilike` condition

Both conditions may use a comparison value representing an SQL-style string pattern[^5] or an arbitrary regex. Due to underlying adapter limitations like in indexedDB, the *only string pattern* supported are **prefix-matching patterns**; since `"foo%"` can be represented as a bounded range scan between `"foo"` (the *smallest* lexicographic-wise) and `"foo\uffff"` (the *largest*[^6] lexicographic-wise).

These conditions only have a few rules, namely:

- For `like` (aka case-sensitive comparison), prefix string patterns, `"foo%"` are expanded into a single `and` condition containing **two range conditions**, `gte` and `lte`, matching between `"foo"` and `"foo\uffff"` for efficiency. Regexps on the other hand, **force manual filtering**.
	- i.e
		- `like(foo, "lorem%")` -> `and(gte(foo, "lorem"), lte(foo, "lorem\uffff"))`.
		- `like(foo, "lorem%%")` -> `and(gte(foo, "lorem%"), lte(foo, "lorem%\uffff"))`.
		- `like(foo, /^lorem/)` -> `like(foo, /^lorem/)` (No change).
	- If the given regex is case-insensitive, it overrides `like`'s preferences.
- For `ilike` (aka case-insensitive comparison), prefix string patterns, `"foo%"` are expanded into an `or` condition containing `and` conditions (also containing two range conditions) matching between all the uppercase and lowercase combinations of `"foo"` and `"foo\uffff"` for efficiency. Regexps on the other hand, **force manual filtering**.
	- i.e
		- `ilike(foo, "ab%")` -> `or(and(gte(foo, "ab"), lte(foo, "ab\uffff")), and(gte(foo, "Ab"), lte(foo, "Ab\uffff")), and(gte(foo, "aB"), lte(foo, "aB\uffff")), and(gte(foo, "AB"), lte(foo, "AB\uffff")))`.
		- `ilike(foo, "lorem%")` -> `ilike(foo, /^lorem/)` (Only patterns up to **4 characters** are expanded).
		- `ilike(foo, /^lorem/)` -> `ilike(foo, /^lorem/)` (No change).
	- If the given regex is case-sensitive, it overrides `ilike`'s preferences.
	- To prevent combinatoric explosions, the expansion to [[#Logic Comparison|logic comparison conditions]] only affects very short strings.

#### `and` condition

- nested `and` conditions are expanded first by `normalizeAndCondition`.
	- i.e
		- `and(eq(foo, 1), and(gte(bar, "A"), lt(baz, 30)))` -> `and(eq(foo, 1), gte(bar, "A"), lt(baz, 30))`.
		- `and(and(and(eq(foo, 1), eq(bar, "A")), lt(baz, 5)), gte(foobar, 20))` -> `and(eq(foo, 1), eq(bar, "A"), lt(baz, 5), gte(foobar, 20))`.
- if an `and` condition containing another `and` condition is passed to `normalizeOtherRelevantConditionsInLogicalComparisonCondition`, it should throw an error.
- deduplicate identical conditions.
	- i.e
		- `and(eq(foo, 2), gte(bar, 4), eq(foo, 2))` -> `and(eq(foo, 2), gte(bar, 4))`.
- if there are **at least two** `gt` or `gte` conditions that affect the **same** column, remove all but the one having the **highest** comparison value.
	- i.e 
		- `and(gt(foo, 10), gte(foo, 1), gt(foo, 20), gte(foo, 19))` -> `gt(foo, 20)`.
		- `and(gt(foo, 10), gte(foo, 1), gte(foo, 20), gt(foo, 19))` -> `gte(foo, 20)`.
		- `and(gt(foo, 10), lt(foo, 31), gte(foo, 20), gt(foo, 19))` -> `and(lt(foo, 31), gte(foo, 20))`.
		- `and(gt(bar, 10), gte(foo, 1), gte(bar, 25), gt(foo, 19))` -> `and(gte(bar, 25), gt(foo, 19))`.
- if there are **at least two** `lt` or `lte` conditions that affect the **same** column, remove all but the one having the **lowest** comparison value.
	- i.e 
		- `and(lt(foo, 10), lte(foo, 1), lt(foo, 20), lte(foo, 19))` -> `lte(foo, 1)`.
		- `and(lt(foo, 10), lte(foo, 20), lt(foo, 1), lt(foo, 19))` -> `lt(foo, 1)`.
		- `and(lt(foo, 10), gt(foo, 31), lte(foo, 20), lt(foo, 19))` -> `and(lt(foo, 10), gte(foo, 20))`.
		- `and(lt(bar, 10), lte(foo, 1), lte(bar, 25), lt(foo, 19))` -> `and(lt(bar, 10), lte(foo, 1))`.
- if an `eq` condition affects the **same column** as one or more range conditions, keep the `eq` only if it satisfies all of them.
	- i.e
		- `and(eq(foo, 10), gt(foo, 5))` -> `eq(foo, 10)`.
		- `and(eq(foo, 10), lte(foo, 10))` -> `eq(foo, 10)`.
- if an `eq` condition affects the **same column** as an `inArray` condition, keep the `eq` only if its value is present in the array.
	- i.e
		- `and(eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `eq(foo, 3)`.
		- `and(gte(bar, 5), eq(foo, 3), inArray(foo, [1, 2, 3, 4]))` -> `and(gte(bar, 5), eq(foo, 3))`.
- if there are **at least two** `inArray` conditions that affect the **same column**, replace them with a single `inArray` condition containing only values present in every comparison array.
	- i.e
		- `and(inArray(foo, [1, 2, 3]), inArray(foo, [2, 3, 4]))` -> `inArray(foo, [2, 3])`.
		- `and(inArray(foo, [1, 2, 3]), inArray(foo, [3, 4, 5]), inArray(foo, [3, 6, 7]))` -> `inArray(foo, [3])`.
- if an `inArray` condition affects the **same column** as one or more range conditions, remove all values from the comparison array that do not satisfy the ranges.
	- i.e
		- `and(inArray(foo, [1, 2, 3, 4, 5]), gt(foo, 3))` -> `inArray(foo, [4, 5])`.
		- `and(inArray(foo, [1, 2, 3, 4, 5]), gte(foo, 2), lt(foo, 5))` -> `inArray(foo, [2, 3, 4])`.
- if only one condition is left, remove the `and`. This **must** occur last for all `and` rules.
	- i.e
		- `and(eq(foo, 19))` -> `eq(foo, 19)`.

#### `or` condition

- nested `or` conditions are expanded first.
	- i.e
		- `or(eq(foo, 1), or(gte(bar, "A"), lt(baz, 30)))` -> `or(eq(foo, 1), gte(bar, "A"), lt(baz, 30))`.
		- `or(or(or(eq(foo, 1), eq(bar, "A")), lt(baz, 5)), gte(foobar, 20))` -> `or(eq(foo, 1), eq(bar, "A"), lt(baz, 5), gte(foobar, 20))`.
- deduplicate identical conditions.
	- i.e
		- `or(eq(foo, 2), gte(bar, 4), eq(foo, 2))` -> `or(eq(foo, 2), gte(bar, 4))`.
- if there are **at least two** `gt` or `gte` conditions that affect the **same column**, keep the one with the **lowest** comparison value.
    - if the lowest comparison value is shared by multiple conditions, prefer `gte` over `gt`.
    - i.e
        - `or(gt(foo, 10), gte(foo, 1), gt(foo, 20), gte(foo, 19))` -> `gte(foo, 1)`.
        - `or(gt(foo, 10), gt(foo, 1), gt(foo, 20))` -> `gt(foo, 1)`.
        - `or(gt(foo, 10), gte(foo, 10))` -> `gte(foo, 10)`.
        - `or(gte(foo, 10), gte(foo, 10))` -> `gte(foo, 10)`.
- if there are **at least two** `lt` or `lte` conditions that affect the **same column**, keep the one with the **highest** comparison value.
    - if the highest comparison value is shared by multiple conditions, prefer `lte` over `lt`.
    - i.e
        - `or(lt(foo, 10), lte(foo, 1), lt(foo, 20), lte(foo, 19))` -> `lt(foo, 20)`.
        - `or(lt(foo, 10), lt(foo, 1), lt(foo, 20))` -> `lt(foo, 20)`.
        - `or(lt(foo, 10), lte(foo, 10))` -> `lte(foo, 10)`.
        - `or(lte(foo, 10), lte(foo, 10))` -> `lte(foo, 10)`.
- if there exists at least one `gt` / `gte` condition and at least one `lt` / `lte` condition, both of which targeting the **same column**, where the `gt` / `gte` condition's comparison value is **smaller** than the `lt` / `lte` condition, the range will match all rows in the table and is effectively useless.
	- i.e
		- `or(gt(foo, 1), lt(foo, 10))` -> `<removed entirely>`.
		- `or(gt(foo, 1), lt(foo, 14), eq(bar, 4))` -> `eq(bar, 4)`.
- if there exists a `gt` / `gte` or `lt` / `lte` condition and an `eq` condition that **share the same comparison value**, combine them into a single `gte` or `lte` respectively.
	- i.e
		- `or(gt(foo, 10), eq(foo, 10))` -> `gte(foo, 10)`.
		- `or(gte(foo, 5), eq(foo, 5), lt(bar, 10))` -> `or(gte(foo, 5), lt(bar, 10))`.
		- `or(gt(foo, 5), eq(bar, 17), lt(bar, 10), eq(bar, 10))` -> `or(gt(foo, 5), eq(bar, 17), lte(bar, 10))`.
- if there exists a `gt` / `gte` or `lt` / `lte` condition and any amount of `eq` conditions that affect the **same column** whose **comparison value is satisfied by the range**, remove the `eq`.
	- i.e
		- `or(gt(foo, 10), eq(foo, 15))` -> `gt(foo, 10)`.
		- `or(gte(foo, 5), eq(foo, 54), lt(bar, 10))` -> `or(gte(foo, 5), lt(bar, 10))`.
		- `or(gt(foo, 5), eq(foo, 13), lt(bar, 10), eq(bar, 15))` -> `or(gt(foo, 5), lte(bar, 10))`.
- if there are **at least two** `eq` conditions that affect the **same column**, combine them into a single `inArray` condition.
	- i.e
		- `or(eq(foo, 1), eq(foo, 2), eq(foo, 3))` -> `inArray(foo, [1, 2, 3])`.
		- `or(eq(foo, 1), eq(foo, 2), eq(foo, 3), eq(foo, 4), eq(foo, 5), eq(bar, 6), eq(bar, 7))` -> `or(inArray(foo, [1, 2, 3, 4, 5]), inArray(bar, [6, 7]))`.
- if there are **at least two** `inArray` conditions that affect the **same column**, replace them with a single `inArray` condition containing all unique values from every comparison array.
	- i.e
		- `or(inArray(foo, [1, 2]), inArray(foo, [2, 3]))` -> `inArray(foo, [1, 2, 3])`.
		- `or(inArray(foo, [1, 2]), inArray(foo, [3, 4]), inArray(foo, [2, 5]))` -> `inArray(foo, [1, 2, 3, 4, 5])`.
- if there exists a `gt` / `gte` or `lt` / `lte` condition and any amount of `inArray` conditions that affect the **same column** whose **comparison values are partially or completely satisfied by the range**, trim out the redundant values in the `inArray` conditions.
	- i.e
		- `or(gt(foo, 10), inArray(foo, [3, 5, 15]))` -> `or(gt(foo, 10), inArray(foo, [3, 5]))`.
		- `or(gte(foo, 5), inArray(foo, [3, 5, 15]), lt(bar, 10))` -> `or(gte(foo, 5), inArray(foo, []), lt(bar, 10))` or `or(gte(foo, 5), lt(bar, 10))`.
	- if the `inArray` condition has comparison values that exactly match that of another `gt` / `gte` or `lt` / `lte`, also trim them out and use `gte` / `lte` respectively.
		- i.e
			- `or(gt(foo, 5), inArray(bar, [2, 5, 10]), lt(bar, 10)` -> `or(gt(foo, 5), lte(bar, 10))`.
- if an `eq` condition affects the **same column** as an `inArray` condition, merge the equality value into the comparison array.
	- i.e
		- `or(eq(foo, 5), inArray(foo, [1, 2, 3]))` -> `inArray(foo, [1, 2, 3, 5])`.
		- `or(eq(foo, 3), inArray(foo, [1, 2, 3]))` -> `inArray(foo, [1, 2, 3])`.
- if the comparison array contains **exactly one value**, convert it to an `eq` condition.
	- i.e
		- `or(inArray(foo, [1]))` -> `eq(foo, 1)`.
- if only one condition is left, remove the `or`. This **must** occur last for all `or` rules.
	- i.e
		- `or(eq(foo, 19))` -> `eq(foo, 19)`.

#### `inArray` condition

- remove duplicate comparison values.
	- i.e
		- `inArray(foo, [1, 2, 2, 3, 3, 3])` -> `inArray(foo, [1, 2, 3])`.
- if the comparison array contains **exactly one value**, convert it to an `eq` condition.
	- i.e
		- `inArray(foo, [1])` -> `eq(foo, 1)`.
		- `inArray(bar, ["A"])` -> `eq(bar, "A")`.
- if the comparison array contains **no values**, remove it.
	- i.e
		- `or(eq(foo, 3), inArray(foo, []))` -> `eq(foo, 3)`.

#### Sorting (TODO: prolly remove this)

- Sort conditions deterministically after all other normalization rules have been applied.
	- This should happen only after flattening, deduplication, merging, and simplification are complete.
- Keep conditions that target the same column adjacent whenever possible.
	- i.e
		- `and(gt(foo, 34), lte(bar, 42), eq(baz, 2), gte(bar, 24), lt(foo, 64))`
		- -> `and(eq(baz, 2), gt(foo, 34), lt(foo, 64), gte(bar, 24), lte(bar, 42))`
- Sort columns in a stable deterministic order.
	- Use the column path order as the final tie-breaker.
	- i.e
		- `and(eq(bar, 2), eq(foo, 1), eq(baz, 3))`
		- -> `and(eq(bar, 2), eq(baz, 3), eq(foo, 1))`
- For `and`, sort from most restrictive to least restrictive.
	- `eq` first
	- `inArray` next, with smaller arrays first
	- `gt` / `gte` next, with higher comparison values first
	- `lt` / `lte` next, with lower comparison values first
	- `not` last
	- i.e
		- `and(lte(bar, 42), eq(baz, 2), gt(foo, 34), gte(bar, 24), lt(foo, 64))`
		- -> `and(eq(baz, 2), gt(foo, 34), lt(foo, 64), gte(bar, 24), lte(bar, 42))`
		- `and(inArray(foo, [1, 2, 3]), eq(bar, 2), inArray(baz, [1]), gt(qux, 10), not(eq(norf, 5)))`
		- -> `and(eq(bar, 2), inArray(baz, [1]), inArray(foo, [1, 2, 3]), gt(qux, 10), not(eq(norf, 5)))`
- For `or`, sort from most permissive to least restrictive.
	- `eq` first
	- `inArray` next, with larger arrays first
	- `gt` / `gte` next, with lower comparison values first
	- `lt` / `lte` next, with higher comparison values first
	- `not` last
	- i.e
		- `or(lte(bar, 42), eq(baz, 2), gt(foo, 34), gte(bar, 24), lt(foo, 64))`
		- -> `or(eq(baz, 2), gt(foo, 34), gte(bar, 24), lt(foo, 64), lte(bar, 42))`
		- `or(inArray(foo, [1]), eq(bar, 2), inArray(baz, [1, 2, 3]), gt(qux, 10), not(eq(norf, 5)))`
		- -> `or(eq(bar, 2), inArray(baz, [1, 2, 3]), inArray(foo, [1]), gt(qux, 10), not(eq(norf, 5)))`
- If two conditions have the same operator class, sort them by their comparison value, then by column path.
	- i.e
		- `and(gt(foo, 34), gt(bar, 12), gt(baz, 20))`
		- -> `and(gt(foo, 34), gt(baz, 20), gt(bar, 12))`
		- `or(lte(foo, 34), lte(bar, 12), lte(baz, 20))`
		- -> `or(lte(bar, 12), lte(baz, 20), lte(foo, 34))`
- If two conditions still compare equally after operator and value sorting, keep their original relative order.

### Query Validation

The next step is ensuring the normalized query isn't nonsensical; `and` [[#Logic Comparison|logic comparison conditions]] in specific. That includes invalid ranges like:

```ts
and(gt(foo, 34), lt(foo, 12));
```

Descriptive errors must be thrown when the following are encountered:

- `gt` / `gte` conditions having a comparison value **higher** than any given `lt` / `lte` targeting the **same column** on the same level.
	- i.e
		- `and(gt(foo, 34), lt(foo, 12))` -> invalid.
		- `and(gt(foo, 34), or(eq(bar, 4), lt(foo, 12)))` -> valid.
- `eq` or `inArray` conditions existing alongside `gt`, `gte`, `lt`, or `lte` targeting the **same column**, with a comparison value not matching the given range, on the same level.
	- i.e
		- `and(gt(foo, 5), eq(foo, 2))`, `and(gte(foo, 32), inArray(foo, [13, 25]))`, `and(lt(foo, 21), inArray(foo, [21, 23, 45]))`, `and(lte(foo, 43), eq(foo, 44))` are all invalid since any given value cannot satisfy both `eq` / `inArray` and the range.
		- `and(gt(foo, 5), eq(foo, 7))`, `and(gte(foo, 14), inArray(foo, [13, 25]))`, `and(lt(foo, 31), inArray(foo, [21, 23, 45]))`, `and(lte(foo, 43), eq(foo, 43))` are all technically valid though.
- combinations of two or more `eq` or `inArray` conditions targeting the **same column** but with conflicting comparison values.
	- i.e
		- `and(eq(foo, 4), eq(foo, 6))`, `and(eq(foo, 1), inArray(foo, [1, 2, 3]), eq(foo, 5), inArray(foo, [5, 6, 7]))` -> invalid.
		- `and(eq(foo, 5), inArray(foo, [1, 2, 3, 4]))` is invalid, however, `and(eq(foo, 5), inArray(foo, [1, 2, 3, 4, 5]))` works since both will match on `5`.

### Plan Creation

A plan describes how a normalized condition tree is executed against an adapter. The objective is to minimize full scans, reduce branching, and maximize index / key-based access. Every plan should converge toward a single dominant access path, with everything else treated as secondary filtering or merge logic.

Bad plans are ones that:

- trigger multiple full scans unnecessarily
- fail to collapse conditions into a single range / key space
- do post-filtering when pre-filtering was possible
- ignore cardinality differences between branches

Good plans:

- pick exactly one dominant scan source per branch-set
- collapse compatible predicates into single scan operations
- push non-indexable work as late as possible
- short-circuit aggressively on empty sets
- dedupe at boundaries

*All decisions assume normalized conditions (no nested logic, simplified ranges, deduped).*

Simple queries like:

```ts
eq(foo, 1);
gt(foo, 1);
gte(foo, 1);
lt(foo, 1);
lte(foo, 1);
and(gt(foo, 1), lt(foo, 10));
```

can be easily converted into a single bounded range scan, assuming `foo` is an indexed column or primary key, and are the most performant queries.

However, slightly complex queries can't be translated to adapters like indexedDB in a single range scan, see rather simple examples:

```ts
and(gt(foo, 1), lt(bar, 10));
and(gt(foo, 1), lt(foo, 10));
or(gt(foo, 10), lt(foo, 1));
or(gt(foo, 1), lt(bar, 10));
```

Assuming both `foo` and `bar` are indexed columns and an array result is required (in contrast to finding the first matching row or a stream of matching rows), the queries could be translated down into: 

1. Perform a range scan for the *narrower* condition (although here, there isn't an obvious pick), and performing an in-memory filtering.
	- Another implementation would be running primary key-only range scans for both `foo` and `bar` and find the intersection of the resulting arrays using the primary key constraint as basis for equality.
	- *NOTE:* Short-circuit whenever the result of  a scan or filtering returns an empty array.
2. Since both [[#Value Comparison|value comparison conditions]] affect the same column, they can be combined into a single bounded range scan without any manual filtering.
3. Perform two range scans and return the union.
	- *NOTE:* No need for deduping since the ranges are disjoint.
4. Perform two range scans and return the deduped union.
	- Another way would be to perform two primary key-only range scans, get the deduped union, and then fetch the final array from the value-only range scan of the deduped primary key union. This is be more efficient for larger datasets.

*Note that these plans may not be efficient if all one needs is the first matched value, or a stream of matched rows.*

Now of course, there'll be many more complex queries but the vast majority can be broken down into key-only range scans + quick manual filtering.

The planning algorithm / semantics depend on whether the output data format should be the first (possibly nullish) matched row, a materialized array of matches, or an asynchronous stream of matched row.

*NOTE:* This assumes that the queries have been completely normalized, e.g. No nested `and` / `or` within `and` / `or`, etc

#### First Matched Row

- all columns are indexed or a primary key constraint,
	- `eq`
		- direct key lookup
		- return immediately if match exists
    - `gt`, `gte`, `lt`, `lte`
        - [[#Value-only Range Scan]].
        - return first match and stop scanning immediately
    - `inArray`
        - perform [[#Key-only Range Scan|key-only range scans]] for each comparison value to get results `A1`, `A2`, ..., `An`.
        - dedupe keys into `B`.
        - execute a [[#Value-only Range Scan|value-only range scan]] using `B`.
        - return first match from result set.
    - `like`, `ilike`
        -  prefix pattern:
		    - convert to bounded range (`gte/lte`)
		    - scan in order of selectivity
		    - return first match
		- regex:
		    - [[#Full Table Scan]]
		    - return first match only
    - `not`
        - only valid forms:
		    - `not(inArray)`
		    - `not(like)`
		    - `not(ilike)`
		- execution:
		    - run base scan → `A`
		    - apply negation filter per row until first valid match → return
    - `and`
        - select most [[#Condition Narrowing|selective predicate]] as scan anchor
		- execute [[#Value-only Range Scan]] → `A`
		- if `A` empty → return early
		- apply remaining value comparisons row-by-row
		- if logic/negation remains:
		    - evaluate lazily
		    - intersect until first valid row is found
	- `or`
		- evaluate each branch condition independently into a candidate plan.
		- execute branch scans ordered by highest [[#Condition Narrowing + Scoring|narrowing score]] first.
		- return the first non-empty result `A`.
		- if multiple branches can be resolved via bounded scans, avoid full table scans by executing only scan-anchored branches.
- a column is not indexed,
	- all operators
	    - [[#Full Table Scan]]
	    - return first matching row via sequential evaluation

#### Array of Matches

- all columns are indexed or a primary key constraint,
	- `gt`, `gte`, `lt`, `lte`, `eq`
	    - collapse into tightest [[#Value-only Range Scan]]
	- `inArray`
	    - perform [[#Key-only Range Scan]] for each value → `A1..An`
	    - dedupe keys into `B`
	    - perform [[#Value-only Range Scan]] using `B`
	    - return result set `C`
	- `like`, `ilike`
	    - prefix:
	        - convert to bounded range scan
	        - execute scan
	    - regex:
	        - [[#Full Table Scan]] unless dominated by another indexed predicate
	- `not`
	    - execute base scan → `A`
	    - filter in-memory → `B`
	    - return `B`
	- `and`
        - choose most [[#Condition Narrowing|selective predicate]] as scan anchor
        - execute [[#Value-only Range Scan]] → `A`
        - if empty → return early
        - apply remaining filters in order of [[#Condition Narrowing + Scoring|cost]]
        - if [[#Logic Comparison|logic comparison conditions]] remain:
            - compute sub-results independently
            - intersect result sets using primary key equality
	- `or`
		- execute each branch condition as an independent plan.
		- merge all result sets into a single array `A`.
		- deduplicate using primary key constraints.
		- return `A`.
			- if [[#Key-only Range Scan]]s were used for efficiency, ensure to use them for a final [[#Value-only Range Scan]], and return that.
- a column is not indexed,
    - all operators
        - [[#Full Table Scan]]
        - filter per row

#### Stream of Matches

- all columns are indexed or a primary key constraint,
    - `eq`
        - stream single row immediately
    - `gt`, `gte`, `lt`, `lte`
        - stream ordered [[#Value-only Range Scan]]
    - `inArray`
        - stream merged key scans in batches
    - `like`, `ilike`
        - prefix → stream range scan
        - regex → stream full scan
    - `and`
        - stream from scan anchor
        - apply filters lazily per row
        - emit only passing rows
	- `or`
		- stream each branch scan in parallel (logically).
		- deduplicate emitted rows by primary key.
		- yield rows as soon as they are seen from any branch.
    - `not`
        - filter stream post-emission
- a column is not indexed,
    - all operators
        - [[#Full Table Scan]]
        - stream with per-row filtering

#### Condition Narrowing + Scoring

The value comparison conditions are ranked in the following order as the most *narrow* under most scenarios:

- Primary key   
    - equality (`eq`) -> 100.
    - [[#Fully Bounded Range|fully bounded range]] -> 90.
    - [[#Partially Bounded Range|partially bounded range]] -> 80.
    - `inArray` -> 70.
    - prefix `like` / `ilike` -> 60.
    - regex `like` / `ilike` -> 5.      
- Index
    - equality (`eq`) -> 95.
    - [[#Fully Bounded Range|fully bounded range]] -> 88.
    - [[#Partially Bounded Range|partially bounded range]] -> 78.
    - `inArray` -> 68.
    - prefix `like` / `ilike` -> 58.
    - regex `like` / `ilike` -> 5.
- Composite Primary Key[^7]
    - full key equality (`eq`) -> 100.
    - [[#Fully Bounded Range|fully bounded range]] -> 90.
    - [[#Partially Bounded Range|partially bounded range]] on the same left-prefix -> 80.
    - `inArray` on the full key -> 70.
    - prefix `like` / `ilike` on the leading string component -> 60.
    - regex `like` / `ilike` -> 5.
- Regular column
    - anything -> 0.

### Plan Caching

Plans are lazily created and cached per query builder instance afterwards. If you which to take advantage of this, don't unnecessarily recreate new instances of them.

I.e. instead of this:

```ts
async function getUserIds() {
	return db.from(Users).select({ id: Users.cols.id }).all();
}
```

Prefer:

```ts
const getUserIds = db.from(Users).select({ id: Users.cols.id }).all;
```

Or if you want early query compilation:

```ts
const compiledQuery = db.from(Users).select({ id: Users.cols.id }).compile()

async function getUserIds() {
	return compileQuery.all();
}
```

### Plan Execution

Here are some examples of how queries could be translated to plans

#### 1) Same-column `and` with a range on both sides

```ts
and(gt(age, 18), gte(age, 21), lt(age, 40), lte(age, 35))
```

Expected breakdown:

- normalize first:    
    - `gte(age, 21)` wins over `gt(age, 18)`
    - `lt(age, 40)` wins over `lte(age, 35)` because `35` is tighter, so final becomes:
    - `and(gte(age, 21), lte(age, 35))`
- plan:
    - perform a single bounded range scan on `age`        
    - no manual filtering needed

#### 2) `and` across different indexed columns

```ts
and(gte(price, 100), lt(stock, 50))
```

Expected breakdown:

- there is no single combined range on one column    
- choose the narrower scan anchor first    
    - whichever column has better selectivity / index strength
- plan:
    - scan the narrower side, say `price >= 100`
    - filter each row against `stock < 50`

#### 3) `or` of disjoint ranges on the same column

```ts
or(lt(score, 10), gt(score, 90))
```

Expected breakdown:

- each branch is independently range-scan friendly
- plan:
    - perform one range scan for `score < 10`
    - perform one range scan for `score > 90`
    - union both result sets
    - dedupe by primary key if needed

#### 4) `or` that collapses into `inArray`

```ts
or(eq(status, "draft"), eq(status, "queued"), eq(status, "sent"))
```

Expected breakdown:

- normalize:
    - collapse into `inArray(status, ["draft", "queued", "sent"])`
- plan:
    - key-only scan each value
    - merge and dedupe keys
    - fetch matching rows in one pass

#### 5) `or` mixing `eq` and range values on the same column

```ts
or(gt(age, 20), eq(age, 20))
```

Expected breakdown:

- normalize:    
    - `or(gt(age, 20), eq(age, 20))` becomes `gte(age, 20)`
- plan:
    - single bounded range scan

#### 6) `inArray` plus range narrowing

```ts
and(inArray(id, [1, 2, 3, 4, 5]), gt(id, 3))
```

Expected breakdown:

- normalize:
    - trim the array to values that satisfy the range
    - becomes `inArray(id, [4, 5])`
- plan:
    - perform key-only scans for `4` and `5`
    - dedupe keys
    - fetch rows

#### 7) `and` with `eq` plus `inArray`

```ts
and(eq(userId, 8), inArray(userId, [3, 8, 9, 10]))
```

Expected breakdown:

- normalize:    
    - `eq(userId, 8)` survives because `8` is in the array
    - the whole `inArray` collapses away        
- plan:    
    - single point lookup on `userId = 8`  

#### 8) `not` over a range-friendly condition

```ts
not(eq(category, "archived"))
```

Expected breakdown:

- normalize:
    - `not(eq(...))` becomes `or(gt(category, "archived"), lt(category, "archived"))`
- plan:    
    - if category is indexed, execute the two branches separately        
    - union the results        
    - dedupe if needed

If the negated form stays as `not(inArray(...))` or `not(like(...))`, then it should be executed as base scan plus in-memory filtering only when nothing tighter is possible.

#### 9) Prefix `like` turning into a bounded scan

```ts
like(title, "Captain%")
```

Expected breakdown:

- normalize:    
    - convert to:        
    - `and(gte(title, "Captain"), lte(title, "Captain\uffff"))`        
- plan:    
    - single bounded range scan on `title`

#### 10) Case-insensitive prefix match with a tiny prefix

```ts
ilike(name, "ab%")
```

Expected breakdown:

- normalize:    
    - expand into the short set of case permutations        
    - `or(and(gte(name, "ab"), lte(name, "ab\uffff")), and(gte(name, "Ab"), lte(name, "Ab\uffff")), and(gte(name, "aB"), lte(name, "aB\uffff")), and(gte(name, "AB"), lte(name, "AB\uffff")))`        
- plan:    
    - run the four bounded scans        
    - union the results

#### 11) Mixed `and` and `or` with shared columns

```ts
and(
	gte(createdAt, "2026-01-01"),
	or(eq(status, "draft"), eq(status, "queued"))
)
```

Expected breakdown:

- normalize the `or`:    
    - `inArray(status, ["draft", "queued"])`        
- plan:    
    - pick the narrower of the two scan candidates        
        - either `createdAt >= ...`            
        - or `status IN (...)`            
    - execute that as the base scan        
    - filter the other condition in-memory

#### 12) `or` with one branch clearly dominating the other

```ts
or(eq(id, 15), and(gte(age, 18), lt(age, 30)))
```

Expected breakdown:

- branch 1:    
    - point lookup on `id = 15`        
- branch 2:    
    - bounded range scan on `age`
- plan:    
    - execute both branches independently        
    - if `id` is a primary key, the point lookup is usually the strongest candidate        
    - union the results

#### 13) Query that becomes a single exact lookup after normalization

```ts
and(eq(userId, 42), gte(userId, 40), lte(userId, 42))
```

Expected breakdown:

- normalize:    
    - all range checks collapse into `eq(userId, 42)`        
- plan:    
    - single point lookup

#### 14) Query that must stay a full scan

```ts
or(regexMatch(description, /foo.+bar/i), lt(createdAt, "2024-01-01"))
```

Expected breakdown:

- if the regex cannot be represented as a prefix scan:    
    - that branch forces manual filtering or a full scan        
- plan:    
    - prefer the indexed `createdAt` branch if it is useful        
    - otherwise fall back to full scan

## Assumptions

- Every table has a primary key constraint; single or composite.
- All comparison values **MUST** be either numbers, strings, dates, array buffers, typed arrays, or regular arrays containing a combination of any of those elements, even if the column being compared with isn't indexed nor a primary key.
	- Comparisons with arbitrary values will not be intuitive nor consistent with regular database implementations anyway.
	- The only exception are `like` and `ilike` which may either use SQL-style[^5] string patterns or regexps.
- When deduping or comparing rows, use their primary key constraints.

## Implementation Notes

- All comparisons are to use the instance method `StorageAdapter.cmp(key1, key2)` method.
- For `and` conditions, prefer to use composite indexes whenever available.
- Prefer `getAll()` over `getAllKeys()` when the datasets are smallish, and / or intersections / deduping are not required.
- Short-circuit in cases where:
	- Any condition with an `and` condition returns an empty array or `undefined`.
	- A `not` condition containing an `and` condition resolving to an empty array or `undefined`.
		- Since that matches every element in the table.
- There should likely be a `range` condition which is just a normalized version of `and(gt, lt)`. Whether this should be exposed or not to the user is unimportant (but there's not much point in it).
	- If not exposed, no need for any normalizations on it in specific.
- Normalization should be done in as few passes as minimal.

## Glossary

### Fully Bounded Range

A combination of [[#Value Comparison|value comparison conditions]] like `gt` / `gte` **AND** `lt` / `lte` targeting the **same column**.

### Partially Bounded Range

One [[#Value Comparison|value comparison condition]] like `gt` / `gte` **OR** `lt` / `lte`, but not both, targeting a column.

### Any Bounded Range

Either a [[#Fully Bounded Range|fully bounded range]] or [[#Partially Bounded Range|partially bounded range]].

### Key-only Range Scan

A scan based of [[#Any Bounded Range|any bounded range]] that returns the primary keys for matches. More efficient for filtering if most or all other scans can also be [[#Key-only Range Scan|key-only range scans]].

### Value-only Range Scan

A scan based of [[#Any Bounded Range|any bounded range]] that returns the rows for matches. More efficient if other ranges do not exist in the query or manual filtering is needed (for cases that cannot be converted to .

### Full Table Scan

A scan that iterates through every row in the entire table. Is the slowest way of scanning for data.


[^1]: The aim is to avoid full table scans as much as possible.

[^2]: Unless a custom condition is present.

[^3]: This vice-versa part feels like a really niche case.

[^4]: Ideally, the aim is to make it as feasible as possible to turn most or the whole query into an optimized lookup / scan.

[^5]: A rather limited subset of prefix-only pattern strings. `foo%`, that can be implemented efficiently.

[^6]: The largest that matters in actual code.

[^7]: In the case of composite keys, this only applies if the column can be used in a way that the index applies (and is not degraded to a full scan).
	
	i.e. The column is the first constituent of the composite key, or there exists another column in an `and` condition that can be used to complete said composite key.
