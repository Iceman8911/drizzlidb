# drizzlidb

Drizzlidb is an early-stage, typesafe ORM layer for IndexedDB with Drizzle-inspired schema ergonomics. It focuses on browser-friendly data modeling first, with a path toward arbitrary KV adapters for non-server bundles later. The public API is intentionally small and builder-oriented so schemas stay composable, immutable, and easy to extend. The goal is to make browser storage feel closer to a relational development experience without losing the realities of IndexedDB or the constraints of bundled client code.

## Installation

```bash
bun add drizzlidb
```

```bash
npm install drizzlidb
```

## Quickstart

```typescript
import { boolean, date, string } from "drizzlidb";

const userColumns = {
	id: string("id").primary({}),
	email: string("email").unique(),
	role: string("role").enum(["admin", "member"]),
	isActive: boolean("isActive").default({ value: true }),
	createdAt: date("createdAt").defaultNow(),
};

type UserInsert = typeof userColumns.id.$infer.insert;
```

## Why drizzlidb

Raw IndexedDB gives you control, but it also leaves you assembling schema rules, type inference, and column semantics by hand. Drizzlidb aims to provide a more familiar ORM-style workflow so browser storage can be modeled with clearer constraints, reusable definitions, and a Drizzle-like mental model. That makes it easier to describe data once and reuse those definitions across inserts, updates, selects, and future adapter targets.

## Design decisions

- Every builder method returns a new object so definitions stay immutable and reusable.
- Tables are intended to map to IndexedDB object stores.
- Nullable columns are opt-in instead of opt-out, which keeps schema intent explicit.
- Undefined values are ignored during inserts and updates, while `null` is stored as data.
- Column builders are the current public focus while the broader ORM surface continues to evolve. 
- Migrations are carried out during db initialization and only then.
- Removing a column that is part of a composite index removes the aforementioned index entirely.

## Development

```bash
bun install
```

```bash
bun run build
bun run dev
bun run test
```

```bash
bun run check-types
bun run lint
bun run format
```

See [CONTRIBUTING.md](../../CONTRIBUTING.md) for workflow and commit guidance.

## Roadmap

Broader table, query, and adapter support is still evolving, including the long-term goal of targeting arbitrary KV backends beyond IndexedDB.

## License

MIT
